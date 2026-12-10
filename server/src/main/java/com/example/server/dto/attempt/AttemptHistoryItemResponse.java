package com.example.server.dto.attempt;

import java.time.OffsetDateTime;
import java.util.List;

public record AttemptHistoryItemResponse(
        Long attemptId,
        Long roomId,
        String roomCode,
        String roomName,
        String subject,
        List<String> topics,
        String mode,
        String status,
        int totalQuestions,
        int answeredCount,
        int correctCount,
        int wrongCount,
        double score10,
        double correctPercent,
        OffsetDateTime startedAt,
        OffsetDateTime submittedAt,
        List<AttemptTopicBreakdownDto> topicBreakdowns
) {}
