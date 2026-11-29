package com.bidtix.auth.dtos;

import com.bidtix.user.domain.User;

import java.util.UUID;

/** The caller's own account: what a client needs to greet them and to choose screens. */
public record MeResponse(UUID id, String email, String fullName, String role) {

    public static MeResponse from(User user) {
        return new MeResponse(user.getPublicId(), user.getEmail(), user.getFullName(), user.getRole().name());
    }
}
