package com.example.server.dto.auth;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

@JsonIgnoreProperties(ignoreUnknown = true)
public record ChangePasswordRequest(
        String token,
        String currentPassword,
        String newPassword
) {}
