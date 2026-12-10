package com.example.server.dto.auth;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

@JsonIgnoreProperties(ignoreUnknown = true)
public record ChangePasswordRequest(
        String username,
        String currentPassword,
        String newPassword
) {}
