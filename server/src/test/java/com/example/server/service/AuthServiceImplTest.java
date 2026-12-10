package com.example.server.service;

import com.example.server.dto.auth.ChangePasswordRequest;
import com.example.server.dto.auth.UpdateProfileRequest;
import com.example.server.entity.UserEntity;
import com.example.server.entity.enums.SystemRole;
import com.example.server.exception.AppException;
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

import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
@DisplayName("Kiểm thử Đơn vị AuthServiceImpl (Đổi mật khẩu & Cập nhật hồ sơ)")
class AuthServiceImplTest {

    @Mock
    private UserRepository userRepository;

    private PasswordEncoder passwordEncoder;
    private AuthServiceImpl authService;
    private UserEntity student;

    @BeforeEach
    void setUp() {
        passwordEncoder = new BCryptPasswordEncoder();
        authService = new AuthServiceImpl(userRepository, passwordEncoder);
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
    @DisplayName("Đổi mật khẩu thành công khi tài khoản hợp lệ và mật khẩu hiện tại đúng")
    void changePassword_SucceedsForValidUser() {
        when(userRepository.findByUsername("student_alice")).thenReturn(Optional.of(student));

        authService.changePassword(new ChangePasswordRequest("student_alice", "password123", "newPass456"));

        assertTrue(passwordEncoder.matches("newPass456", student.getPasswordHash()));
        verify(userRepository).save(student);
    }

    @Test
    @DisplayName("Từ chối đổi mật khẩu khi mật khẩu hiện tại không đúng")
    void changePassword_RejectsWrongCurrentPassword() {
        when(userRepository.findByUsername("student_alice")).thenReturn(Optional.of(student));

        AppException ex = assertThrows(AppException.class, () ->
                authService.changePassword(new ChangePasswordRequest("student_alice", "wrongPass", "newPass456"))
        );
        assertEquals("Mật khẩu hiện tại không chính xác", ex.getMessage());
    }

    @Test
    @DisplayName("Từ chối đổi mật khẩu mới ngắn hơn 6 ký tự")
    void changePassword_RejectsShortNewPassword() {
        AppException ex = assertThrows(AppException.class, () ->
                authService.changePassword(new ChangePasswordRequest("student_alice", "password123", "123"))
        );
        assertEquals("Mật khẩu mới phải có ít nhất 6 ký tự", ex.getMessage());
    }

    @Test
    @DisplayName("Cập nhật displayName và email thành công")
    void updateProfile_UpdatesStudentInfo() {
        when(userRepository.findByUsername("student_alice")).thenReturn(Optional.of(student));
        when(userRepository.save(student)).thenReturn(student);

        var resp = authService.updateProfile(new UpdateProfileRequest("student_alice", "Alice Nguyễn", "alice.new@mooc.local"));

        assertEquals("Alice Nguyễn", resp.displayName());
        assertEquals("alice.new@mooc.local", resp.email());
        verify(userRepository).save(student);
    }
}
