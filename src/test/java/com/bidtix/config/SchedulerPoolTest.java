package com.bidtix.config;

import com.bidtix.support.PostgresIntegrationTest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler;

import static org.assertj.core.api.Assertions.assertThat;

class SchedulerPoolTest extends PostgresIntegrationTest {

    /** The scheduler Spring Boot builds from {@code spring.task.scheduling.*}, which runs the {@code @Scheduled} jobs. */
    @Autowired ThreadPoolTaskScheduler taskScheduler;

    @Test
    void theScheduledJobsHaveFiveThreads_soTheThreeThatCallVnpayCannotTakeThemAll() {
        assertThat(taskScheduler.getScheduledThreadPoolExecutor().getCorePoolSize()).isEqualTo(5);
    }
}
