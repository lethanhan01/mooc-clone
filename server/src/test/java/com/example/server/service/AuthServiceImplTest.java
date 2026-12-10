package com.example.server.service;

import com.example.server.dto.auth.ChangePasswordRequest;
import com.example.server.dto.auth.UpdateProfileRequest;
import com.example.server.entity.SessionEntity;
import com.example.server.entity.UserEntity;
import com.example.server.entity.enums.SystemRole;
import com.example.server.exception.AppException;
import com.example.server.repository.SessionRepository;
import com.example.server.repository.UserRepository;
import com.example.server.security.SecurityUtil;
import com.example.server.service.impl.AuthServiceImpl;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
@DisplayName("Kiểm thử Đơn vị AuthServiceImpl (Đổi mật khẩu & Cập nhật hồ sơ)")
class AuthServiceImplTest {

    @Mock
    private UserRepository userRepository;
    @Mock
    private SessionRepository sessionRepository;

    private PasswordEncoder passwordEncoder;
    private AuthServiceImpl authService;
    private UserEntity student;

    @BeforeEach
    void setUp() {
        passwordEncoder = new BCryptPasswordEncoder();
        authService = new AuthServiceImpl(userRepository, sessionRepository, passwordEncoder);
        student = new UserEntity(
                "student_alice",
                "alice@mooc.local",
                passwordEncoder.encode("password123"),
                "Nguyễn Thị Alice",
                SystemRole.STUDENT
        );
    }

    @AfterEach
    void tearDown() {
        SecurityUtil.clear();
    }

    @Test
    @DisplayName("Đổi mật khẩu thành công khi phiên hợp lệ và mật khẩu hiện tại đúng")
    void changePassword_SucceedsForValidSession() {
        SessionEntity session = new SessionEntity(student, new byte[]{1}, OffsetDateTime.now(ZoneOffset.UTC).plusDays(1));
        when(sessionRepository.findByTokenHashAndRevokedAtIsNull(any())).thenReturn(Optional.of(session));

        authService.changePassword("valid-token", new ChangePasswordRequest("valid-token", "password123", "newPass456"));

        assertTrue(passwordEncoder.matches("newPass456", student.getPasswordHash()));
        verify(userRepository).save(student);
    }

    @Test
    @DisplayName("Từ chối đổi mật khẩu khi mật khẩu hiện tại không đúng")
    void changePassword_RejectsWrongCurrentPassword() {
        SessionEntity session = new SessionEntity(student, new byte[]{1}, OffsetDateTime.now(ZoneOffset.UTC).plusDays(1));
        when(sessionRepository.findByTokenHashAndRevokedAtIsNull(any())).thenReturn(Optional.of(session));

        AppException ex = assertThrows(AppException.class, () ->
                authService.changePassword("valid-token", new ChangePasswordRequest("valid-token", "wrongPass", "newPass456"))
        );
        assertEquals("Mật khẩu hiện tại không chính xác", ex.getMessage());
    }

    @Test
    @DisplayName("Từ chối đổi mật khẩu mới ngắn hơn 6 ký tự")
    void changePassword_RejectsShortNewPassword() {
        AppException ex = assertThrows(AppException.class, () ->
                authService.changePassword("valid-token", new ChangePasswordRequest("valid-token", "password123", "123"))
        );
        assertEquals("Mật khẩu mới phải có ít nhất 6 ký tự", ex.getMessage());
    }

    @Test
    @DisplayName("Cập nhật displayName và email thành công")
    void updateProfile_UpdatesStudentInfo() {
        SessionEntity session = new SessionEntity(student, new byte[]{1}, OffsetDateTime.now(ZoneOffset.UTC).plusDays(1));
        when(sessionRepository.findByTokenHashAndRevokedAtIsNull(any())).thenReturn(Optional.of(session));
        when(userRepository.save(student)).thenReturn(student);

        var resp = authService.updateProfile("valid-token", new UpdateProfileRequest("valid-token", "Alice Nguyễn", "alice.new@mooc.local"));

        assertEquals("Alice Nguyễn", resp.displayName());
        assertEquals("alice.new@mooc.local", resp.email());
        verify(userRepository).save(student);
    }
}
