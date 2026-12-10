package com.example.server.service;

import com.example.server.dto.attempt.AttemptHistoryItemResponse;
import com.example.server.dto.attempt.AttemptResultResponse;
import com.example.server.dto.attempt.StartAttemptRequest;

import java.util.List;

public interface ExamAttemptService {
    AttemptResultResponse startAttempt(StartAttemptRequest request);
    void submitAnswer(Long attemptId, Long questionId, Long selectedOptionId);
    AttemptResultResponse submitExam(Long attemptId);
    AttemptResultResponse getResult(Long attemptId);
    List<AttemptHistoryItemResponse> getMyAttempts();
}
