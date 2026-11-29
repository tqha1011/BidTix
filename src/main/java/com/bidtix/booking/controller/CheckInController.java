package com.bidtix.booking.controller;

import com.bidtix.booking.dtos.CheckInRequest;
import com.bidtix.booking.dtos.CheckInResponse;
import com.bidtix.booking.service.CheckInService;
import com.bidtix.config.exceptions.BusinessException;
import com.bidtix.config.exceptions.ErrorCode;
import com.bidtix.config.ratelimit.RateLimited;
import com.bidtix.config.security.CurrentUser;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.enums.ParameterIn;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.security.Principal;
import java.util.UUID;

/** The gate of an event. There is no staff role yet, so the event's organizer scans. */
@RestController
@RequestMapping("/api/v1/events/{eventPublicId}/check-ins")
@RequiredArgsConstructor
public class CheckInController {

    private static final int MAX_KEY_LENGTH = 64; // tickets.idempotency_key

    private final CheckInService checkInService;

    /**
     * Admits one ticket. Its own rate limit: a gate scans far more often than the default limit allows.
     * Needs an {@code Idempotency-Key} header, one per scan: the scanner keeps it and sends it again while it does not
     * know the outcome (no answer, 5xx), and makes a new one once it does.
     */
    @PostMapping
    @PreAuthorize("hasRole('ORGANIZER')")
    @RateLimited(policy = "check-in", by = RateLimited.KeyBy.USER)
    // checked below, not by Spring, so that a missing header gets the same error code as a bad one
    @Parameter(name = "Idempotency-Key", in = ParameterIn.HEADER, required = true,
            description = "Client-made key of one scan (1 to 64 characters, e.g. a UUID). Send it again only while the "
                    + "outcome of that scan is unknown.")
    public CheckInResponse checkIn(@PathVariable UUID eventPublicId, @Valid @RequestBody CheckInRequest request,
                                   @RequestHeader(name = "Idempotency-Key", required = false) String idempotencyKey,
                                   Principal principal) {
        if (idempotencyKey == null || idempotencyKey.isBlank() || idempotencyKey.length() > MAX_KEY_LENGTH) {
            throw new BusinessException(ErrorCode.INVALID_REQUEST,
                    "Idempotency-Key header is required (1 to " + MAX_KEY_LENGTH + " characters)");
        }
        return checkInService.checkIn(CurrentUser.publicId(principal), eventPublicId, request.ticketPublicId(),
                idempotencyKey);
    }
}
