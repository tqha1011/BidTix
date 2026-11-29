package com.bidtix.auth.controller;

import com.bidtix.auth.dtos.MeResponse;
import com.bidtix.auth.service.AuthService;
import com.bidtix.config.security.CurrentUser;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.security.Principal;

/** Outside {@code /api/v1/auth}, which needs no login: the caller is the subject of the access token. */
@RestController
@RequestMapping("/api/v1/me")
@RequiredArgsConstructor
public class MeController {

    private final AuthService authService;

    /** Any logged-in user; 404 {@code USER_NOTFOUND} when the account of the token is gone. */
    @GetMapping
    public MeResponse me(Principal principal) {
        return MeResponse.from(authService.currentUser(CurrentUser.publicId(principal)));
    }
}
