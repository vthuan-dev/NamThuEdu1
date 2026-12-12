<?php

namespace Tests\Feature;

use App\Models\Exam;
use App\Models\Submission;
use App\Models\TestAssignment;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class IeltsRetakeAvailabilityTest extends TestCase
{
    use RefreshDatabase;

    private function fixture(int $limit = 2): array
    {
        $teacher = User::factory()->create(['uRole' => 'teacher']);
        $student = User::factory()->create(['uRole' => 'student', 'age_group' => 'adults']);
        $exam = Exam::create([
            'eTeacher_id' => $teacher->uId, 'eTitle' => 'IELTS retake availability',
            'eType' => 'IELTS', 'eSkill' => 'reading', 'eScope' => 'skill',
            'eStatus' => 'published', 'eIs_private' => false, 'eDuration_minutes' => 20,
        ]);
        $assignment = TestAssignment::create([
            'exam_id' => $exam->eId, 'taTarget_type' => 'student', 'taTarget_id' => $student->uId,
            'taDeadline' => now()->addDays(3), 'taMax_attempt' => $limit, 'taCreated_at' => now(),
        ]);
        $this->actingAs($student, 'sanctum');

        return [$student, $exam, $assignment, "/api/student/exams/{$exam->eId}/start-direct"];
    }

    public function test_last_attempt_can_resume_but_cannot_restart_and_destroy_the_active_session(): void
    {
        [, , $assignment, $url] = $this->fixture(1);
        $body = ['assignment_id' => $assignment->taId];
        $id = $this->postJson($url, $body)->assertOk()->json('data.submissionId');
        $this->postJson($url, $body)->assertOk()->assertJsonPath('data.submissionId', $id);
        $this->postJson($url.'?fresh=1', $body)->assertForbidden();
        $this->assertSame('in_progress', Submission::findOrFail($id)->sStatus);
        $this->assertDatabaseCount('submissions', 1);
    }

    public function test_unopened_assignment_cannot_replace_the_current_open_assignment(): void
    {
        [$student, $exam, $open, $url] = $this->fixture();
        $future = TestAssignment::create([
            'exam_id' => $exam->eId, 'taTarget_type' => 'student', 'taTarget_id' => $student->uId,
            'taStart_time' => now()->addDay(), 'taDeadline' => now()->addDays(3),
            'taMax_attempt' => 1, 'taCreated_at' => now(),
        ]);
        $id = $this->postJson($url)->assertOk()->json('data.submissionId');
        $this->assertEquals($open->taId, Submission::findOrFail($id)->assignment_id);
        $this->postJson($url, ['assignment_id' => $future->taId])->assertForbidden();
        $this->assertDatabaseCount('submissions', 1);
    }

    public function test_a_new_assignment_has_its_own_attempt_pool(): void
    {
        [$student, $exam, $old, $url] = $this->fixture(1);
        $id = $this->postJson($url, ['assignment_id' => $old->taId])->assertOk()->json('data.submissionId');
        Submission::findOrFail($id)->update(['sStatus' => 'graded', 'sSubmit_time' => now()]);
        $new = $old->replicate();
        $new->save();
        $second = $this->postJson($url, ['assignment_id' => $new->taId])->assertOk()->json('data.submissionId');
        $this->assertNotEquals($id, $second);
        $this->assertEquals(1, Submission::findOrFail($second)->sAttempt);
        $this->assertEquals($new->taId, Submission::findOrFail($second)->assignment_id);
        $this->postJson($url, ['assignment_id' => $old->taId])->assertForbidden();
    }

    public function test_expired_attempt_finalizes_once_and_the_next_retake_receives_a_new_timer(): void
    {
        [, , $assignment, $url] = $this->fixture();
        $this->travelTo(now()->startOfSecond());
        $body = ['assignment_id' => $assignment->taId];
        $id = $this->postJson($url, $body)->assertOk()->json('data.submissionId');
        $this->travel(21)->minutes();
        $this->postJson($url, $body)->assertOk()->assertJsonPath('status', 'finalized');
        $this->assertNotSame('in_progress', Submission::findOrFail($id)->sStatus);
        $next = $this->postJson($url, $body)->assertOk()->assertJsonPath('data.time_remaining', 1200)->json('data.submissionId');
        $this->assertNotEquals($id, $next);
        $this->postJson($url, $body)->assertOk()->assertJsonPath('data.submissionId', $next);
        $this->assertDatabaseCount('submissions', 2);
    }
}
