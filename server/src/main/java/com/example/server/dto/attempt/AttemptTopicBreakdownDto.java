package com.example.server.dto.attempt;

public record AttemptTopicBreakdownDto(
        String topic,
        int totalQuestions,
        int correctCount,
        double score10,
        double correctPercent
) {}
