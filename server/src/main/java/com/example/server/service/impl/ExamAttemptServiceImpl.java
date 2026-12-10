package com.example.server.service.impl;

import com.example.server.dto.attempt.AttemptAnswerResponse;
import com.example.server.dto.attempt.AttemptHistoryItemResponse;
import com.example.server.dto.attempt.AttemptResultResponse;
import com.example.server.dto.attempt.AttemptTopicBreakdownDto;
import com.example.server.dto.attempt.StartAttemptRequest;
import com.example.server.entity.AttemptAnswerEntity;
import com.example.server.entity.ExamAttemptEntity;
import com.example.server.entity.ExamRoomEntity;
import com.example.server.entity.QuestionEntity;
import com.example.server.entity.QuestionOptionEntity;
import com.example.server.entity.UserEntity;
import com.example.server.entity.enums.AttemptMode;
import com.example.server.entity.enums.AttemptStatus;
import com.example.server.entity.enums.QuestionStatus;
import com.example.server.entity.enums.RoomStatus;
import com.example.server.entity.enums.SystemRole;
import com.example.server.exception.AppException;
import com.example.server.exception.ErrorCode;
import com.example.server.repository.AttemptAnswerRepository;
import com.example.server.repository.ExamAttemptRepository;
import com.example.server.repository.ExamRoomRepository;
import com.example.server.repository.QuestionOptionRepository;
import com.example.server.repository.QuestionRepository;
import com.example.server.repository.UserRepository;
import com.example.server.security.SecurityUtil;
import com.example.server.service.ExamAttemptService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

@Service
@Transactional
public class ExamAttemptServiceImpl implements ExamAttemptService {

    private static final String ATTEMPT_NOT_FOUND_PREFIX = "Không tìm thấy lượt thi với ID: ";
    private static final long SUBMIT_GRACE_PERIOD_SECONDS = 2L;

    private final ExamAttemptRepository attemptRepository;
    private final AttemptAnswerRepository answerRepository;
    private final QuestionRepository questionRepository;
    private final QuestionOptionRepository optionRepository;
    private final ExamRoomRepository roomRepository;
    private final UserRepository userRepository;

    public ExamAttemptServiceImpl(ExamAttemptRepository attemptRepository,
                                  AttemptAnswerRepository answerRepository,
                                  QuestionRepository questionRepository,
                                  QuestionOptionRepository optionRepository,
                                  ExamRoomRepository roomRepository,
                                  UserRepository userRepository) {
        this.attemptRepository = attemptRepository;
        this.answerRepository = answerRepository;
        this.questionRepository = questionRepository;
        this.optionRepository = optionRepository;
        this.roomRepository = roomRepository;
        this.userRepository = userRepository;
    }

    @Override
    public AttemptResultResponse startAttempt(StartAttemptRequest request) {
        UserEntity currentUser = SecurityUtil.getCurrentUser()
                .orElseGet(() -> userRepository.findAll().stream().findFirst()
                        .orElseThrow(() -> new AppException(ErrorCode.USER_NOT_EXISTED, "Vui lòng đăng nhập để bắt đầu lượt thi")));

        ExamAttemptEntity attempt = new ExamAttemptEntity();
        attempt.setUser(currentUser);
        attempt.setMode(request.mode() != null ? request.mode() : AttemptMode.PRACTICE);
        attempt.setStatus(AttemptStatus.IN_PROGRESS);

        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        attempt.setStartedAt(now);

        if (request.roomCode() != null && !request.roomCode().isBlank()) {
            ExamRoomEntity room = roomRepository.findByRoomCode(request.roomCode())
                    .orElseThrow(() -> new AppException(ErrorCode.ROOM_NOT_FOUND, "Không tìm thấy phòng: " + request.roomCode()));

            if (room.getStatus() == RoomStatus.RUNNING && room.getEndsAt() != null && !now.isBefore(room.getEndsAt())) {
                room.setStatus(RoomStatus.ENDED);
                room.setEndedAt(room.getEndsAt());
                roomRepository.save(room);
            }

            if (room.getStatus() == RoomStatus.ENDED || room.getStatus() == RoomStatus.CANCELLED) {
                throw new AppException(ErrorCode.ROOM_ALREADY_ENDED, "Phòng thi đã kết thúc");
            }

            attempt.setRoom(room);
            // Nếu phòng đang RUNNING có mốc endsAt chuẩn từ Server, đồng bộ deadline của thí sinh theo endsAt của phòng
            if (room.getEndsAt() != null) {
                attempt.setDeadlineAt(room.getEndsAt());
            } else {
                attempt.setDeadlineAt(now.plusSeconds(room.getDurationSeconds()));
            }
        } else {
            attempt.setDeadlineAt(now.plusSeconds(1800)); // 30 phút mặc định cho luyện tập
        }

        ExamAttemptEntity saved = attemptRepository.save(attempt);

        // Khởi tạo danh sách câu hỏi cho attempt (chỉ lấy câu hỏi ACTIVE)
        List<QuestionEntity> questions = questionRepository.findAll().stream()
                .filter(q -> q.getStatus() == QuestionStatus.ACTIVE)
                .collect(Collectors.toCollection(ArrayList::new));
        Collections.shuffle(questions);
        int takeCount = Math.min(questions.size(), 10);
        List<AttemptAnswerEntity> answers = new ArrayList<>();
        for (int i = 0; i < takeCount; i++) {
            AttemptAnswerEntity answer = new AttemptAnswerEntity(saved, questions.get(i), i + 1);
            answers.add(answer);
        }
        answerRepository.saveAll(answers);
        saved.setAnswers(answers);

        return toResponseDto(saved);
    }

    @Override
    public void submitAnswer(Long attemptId, Long questionId, Long selectedOptionId) {
        ExamAttemptEntity attempt = attemptRepository.findById(attemptId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, ATTEMPT_NOT_FOUND_PREFIX + attemptId));

        UserEntity currentUser = SecurityUtil.getCurrentUser().orElse(null);
        if (currentUser != null && !attempt.getUser().getId().equals(currentUser.getId())) {
            throw new AppException(ErrorCode.UNAUTHORIZED, "Bạn không có quyền thao tác trên lượt thi của thí sinh khác");
        }

        if (attempt.getStatus() != AttemptStatus.IN_PROGRESS) {
            throw new AppException(ErrorCode.ROOM_ALREADY_ENDED, "Bài thi đã nộp hoặc đã kết thúc, không thể nộp thêm đáp án");
        }

        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);

        // Kiểm tra nếu phòng thi đã bị đóng sớm hoặc hết giờ (kèm Grace Period 2 giây)
        ExamRoomEntity room = attempt.getRoom();
        if (room != null) {
            if (room.getStatus() == RoomStatus.RUNNING
                    && room.getEndsAt() != null
                    && now.isAfter(room.getEndsAt().plusSeconds(SUBMIT_GRACE_PERIOD_SECONDS))) {
                room.setStatus(RoomStatus.ENDED);
                room.setEndedAt(room.getEndsAt());
                roomRepository.save(room);
            }
            if (room.getStatus() == RoomStatus.ENDED || room.getStatus() == RoomStatus.CANCELLED) {
                attempt.setStatus(AttemptStatus.TIMED_OUT);
                attemptRepository.save(attempt);
                throw new AppException(ErrorCode.ROOM_ALREADY_ENDED, "Phòng thi đã kết thúc, không thể nộp thêm đáp án");
            }
        }

        if (attempt.getDeadlineAt() != null
                && now.isAfter(attempt.getDeadlineAt().plusSeconds(SUBMIT_GRACE_PERIOD_SECONDS))) {
            attempt.setStatus(AttemptStatus.TIMED_OUT);
            attemptRepository.save(attempt);
            throw new AppException(ErrorCode.ROOM_ALREADY_ENDED, "Đã hết thời gian làm bài thi");
        }

        AttemptAnswerEntity answer = answerRepository.findByIdAttemptIdAndIdQuestionId(attemptId, questionId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Không tìm thấy câu hỏi trong lượt thi: " + questionId));

        if (selectedOptionId != null) {
            QuestionOptionEntity option = optionRepository.findById(selectedOptionId)
                    .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, "Phương án không tồn tại: " + selectedOptionId));
            answer.setSelectedOption(option);
        } else {
            answer.setSelectedOption(null);
        }
        answer.setAnsweredAt(now);
        answerRepository.save(answer);
    }

    @Override
    public AttemptResultResponse submitExam(Long attemptId) {
        ExamAttemptEntity attempt = attemptRepository.findById(attemptId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, ATTEMPT_NOT_FOUND_PREFIX + attemptId));

        UserEntity currentUser = SecurityUtil.getCurrentUser().orElse(null);
        if (currentUser != null && !attempt.getUser().getId().equals(currentUser.getId())) {
            throw new AppException(ErrorCode.UNAUTHORIZED, "Bạn không có quyền nộp bài thi của thí sinh khác");
        }

        if (attempt.getStatus() == AttemptStatus.IN_PROGRESS) {
            attempt.setStatus(AttemptStatus.SUBMITTED);
            OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
            attempt.setSubmittedAt(now);
            attempt.setGradedAt(now);
            attemptRepository.save(attempt);
        }

        return toResponseDto(attempt);
    }

    @Override
    @Transactional(readOnly = true)
    public AttemptResultResponse getResult(Long attemptId) {
        ExamAttemptEntity attempt = attemptRepository.findById(attemptId)
                .orElseThrow(() -> new AppException(ErrorCode.RESOURCE_NOT_FOUND, ATTEMPT_NOT_FOUND_PREFIX + attemptId));

        UserEntity currentUser = SecurityUtil.getCurrentUser().orElse(null);
        if (currentUser != null
                && currentUser.getSystemRole() != SystemRole.TEACHER
                && !attempt.getUser().getId().equals(currentUser.getId())) {
            throw new AppException(ErrorCode.UNAUTHORIZED, "Bạn không có quyền xem kết quả bài thi của thí sinh khác");
        }

        return toResponseDto(attempt);
    }

    @Override
    @Transactional(readOnly = true)
    public List<AttemptHistoryItemResponse> getMyAttempts() {
        UserEntity currentUser = SecurityUtil.getCurrentUser()
                .orElseGet(() -> userRepository.findAll().stream().findFirst()
                        .orElseThrow(() -> new AppException(ErrorCode.USER_NOT_EXISTED, "Vui lòng đăng nhập để xem lịch sử thi")));

        List<ExamAttemptEntity> attempts = attemptRepository.findByUserIdOrderByStartedAtDesc(currentUser.getId());
        if (attempts.isEmpty()) {
            return List.of();
        }

        List<Long> attemptIds = attempts.stream().map(ExamAttemptEntity::getId).toList();
        Map<Long, List<AttemptAnswerEntity>> answersByAttempt = answerRepository
                .findWithDetailsByIdAttemptIdIn(attemptIds)
                .stream()
                .sorted(Comparator.comparingInt(AttemptAnswerEntity::getPosition))
                .collect(Collectors.groupingBy(ans -> ans.getAttempt().getId()));

        List<AttemptHistoryItemResponse> history = new ArrayList<>();
        for (ExamAttemptEntity attempt : attempts) {
            List<AttemptAnswerEntity> attemptAnswers = answersByAttempt.getOrDefault(attempt.getId(), List.of());
            int total = attemptAnswers.size();
            int answered = 0;
            int correct = 0;
            Map<String, int[]> perTopicCounts = new LinkedHashMap<>();

            for (AttemptAnswerEntity ans : attemptAnswers) {
                String topic = (ans.getQuestion() != null && ans.getQuestion().getTopic() != null && !ans.getQuestion().getTopic().isBlank())
                        ? ans.getQuestion().getTopic().trim()
                        : "Tổng hợp";
                int[] counts = perTopicCounts.computeIfAbsent(topic, k -> new int[2]);
                counts[0]++;

                QuestionOptionEntity opt = ans.getSelectedOption();
                if (opt != null) {
                    answered++;
                    if (opt.isCorrect()) {
                        correct++;
                        counts[1]++;
                    }
                }
            }

            List<AttemptTopicBreakdownDto> breakdowns = new ArrayList<>();
            for (Map.Entry<String, int[]> entry : perTopicCounts.entrySet()) {
                int topicTotal = entry.getValue()[0];
                int topicCorrect = entry.getValue()[1];
                double topicScore = topicTotal > 0 ? Math.round((topicCorrect * 10.0 / topicTotal) * 100.0) / 100.0 : 0.0;
                double topicPercent = topicTotal > 0 ? Math.round((topicCorrect * 100.0 / topicTotal) * 100.0) / 100.0 : 0.0;
                breakdowns.add(new AttemptTopicBreakdownDto(entry.getKey(), topicTotal, topicCorrect, topicScore, topicPercent));
            }

            ExamRoomEntity room = attempt.getRoom();
            Set<String> topicSet = new LinkedHashSet<>(perTopicCounts.keySet());
            String roomTopic = (room != null && room.getTopic() != null && !room.getTopic().isBlank())
                    ? room.getTopic().trim()
                    : null;
            if (roomTopic != null) {
                topicSet.add(roomTopic);
            }
            List<String> topics = new ArrayList<>(topicSet);

            String subject;
            if (roomTopic != null) {
                subject = roomTopic;
            } else if (topics.size() == 1) {
                subject = topics.get(0);
            } else if (topics.size() > 1) {
                subject = "Tổng hợp nhiều môn";
            } else {
                subject = "Tổng hợp";
            }

            String roomName;
            if (room != null && room.getName() != null && !room.getName().isBlank()) {
                roomName = room.getName();
            } else if (topics.size() == 1) {
                roomName = "Luyện tập · " + topics.get(0);
            } else {
                roomName = "Phiên luyện tập";
            }

            int wrong = answered - correct;
            double score10 = total > 0 ? Math.round((correct * 10.0 / total) * 100.0) / 100.0 : 0.0;
            double correctPercent = total > 0 ? Math.round((correct * 100.0 / total) * 100.0) / 100.0 : 0.0;

            history.add(new AttemptHistoryItemResponse(
                    attempt.getId(),
                    room != null ? room.getId() : null,
                    room != null ? room.getRoomCode() : null,
                    roomName,
                    subject,
                    topics,
                    attempt.getMode().name(),
                    attempt.getStatus().name(),
                    total,
                    answered,
                    correct,
                    wrong,
                    score10,
                    correctPercent,
                    attempt.getStartedAt(),
                    attempt.getSubmittedAt(),
                    breakdowns
            ));
        }

        return history;
    }

    private AttemptResultResponse toResponseDto(ExamAttemptEntity entity) {
        List<AttemptAnswerEntity> answers = answerRepository.findByIdAttemptIdOrderByPositionAsc(entity.getId());
        int total = answers.size();
        int answered = 0;
        int correct = 0;

        List<AttemptAnswerResponse> answerDtos = new ArrayList<>();
        for (AttemptAnswerEntity ans : answers) {
            QuestionOptionEntity opt = ans.getSelectedOption();
            Long selectedId = null;
            if (opt != null) {
                selectedId = opt.getId();
                answered++;
                if (opt.isCorrect()) {
                    correct++;
                }
            }
            answerDtos.add(new AttemptAnswerResponse(
                    ans.getQuestion().getId(),
                    ans.getPosition(),
                    selectedId,
                    ans.getAnsweredAt()
            ));
        }

        int wrong = answered - correct;
        int unanswered = total - answered;
        double score10 = total > 0 ? Math.round((correct * 10.0 / total) * 100.0) / 100.0 : 0.0;
        double correctPercent = total > 0 ? Math.round((correct * 100.0 / total) * 100.0) / 100.0 : 0.0;

        return new AttemptResultResponse(
                entity.getId(),
                entity.getUser().getId(),
                entity.getUser().getUsername(),
                entity.getUser().getDisplayName(),
                entity.getRoom() != null ? entity.getRoom().getId() : null,
                entity.getRoom() != null ? entity.getRoom().getRoomCode() : null,
                entity.getMode().name(),
                entity.getStatus().name(),
                total,
                answered,
                correct,
                wrong,
                unanswered,
                score10,
                correctPercent,
                entity.getStartedAt(),
                entity.getSubmittedAt(),
                answerDtos
        );
    }
}
