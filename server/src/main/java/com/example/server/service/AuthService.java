package com.example.server.service;

import com.example.server.dto.auth.AuthResponse;
import com.example.server.dto.auth.ChangePasswordRequest;
import com.example.server.dto.auth.LoginRequest;
import com.example.server.dto.auth.RegisterRequest;
import com.example.server.dto.auth.UpdateProfileRequest;
import com.example.server.dto.auth.UserProfileResponse;

public interface AuthService {
    UserProfileResponse register(RegisterRequest request);
    AuthResponse login(LoginRequest request);
    UserProfileResponse getMe();
    void changePassword(ChangePasswordRequest request);
    UserProfileResponse updateProfile(UpdateProfileRequest request);
}
