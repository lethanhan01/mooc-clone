package com.example.server.dto.auth;

public record AuthResponse(
        Long userId,
        String username,
        String displayName,
        String role
) {}
