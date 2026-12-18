<?php

namespace Tests\Feature;

use Tests\TestCase;
use App\Models\User;
use App\Models\Exam;
use App\Models\TestAssignment;
use App\Models\Submission;
use Illuminate\Foundation\Testing\RefreshDatabase;

/**
 * Regression cho bug "Giao rồi muốn chỉnh lại các yêu cầu chưa được".
 *
 * Trước khi fix, PUT /teacher/assignments/{id} validate/ghi vào các cột KHÔNG
 * tồn tại (taMax_attempts số nhiều, taIs_mandatory, ...) và thao tác 2 bảng
 * pivot đã bị bỏ → không lưu được gì hoặc lỗi khi ->load('students').
 */
class AssignmentUpdateTest extends TestCase
{
    use RefreshDatabase;

    protected $teacher;
    protected $teacherToken;

    protected function setUp(): void
    {
        parent::setUp();
        $this->teacher = User::factory()->create(['uRole' => 'teacher']);
        $this->teacherToken = $this->teacher->createToken('test')->plainTextToken;
    }

    private function teacherHeader(): array
    {
        return ['Authorization' => 'Bearer ' . $this->teacherToken];
    }

    private function makeAssignment(): TestAssignment
    {
        $student = User::factory()->create(['uRole' => 'student', 'age_group' => 'teens']);

        $exam = Exam::create([
            'eTitle' => 'Đề mẫu',
            'eType' => 'THPT',
            'eSkill' => 'reading',
            'eDuration_minutes' => 60,
            'eStatus' => 'published',
            'eTeacher_id' => $this->teacher->uId,
            'age_group' => 'teens',
        ]);

        return TestAssignment::create([
            'exam_id' => $exam->eId,
            'taTarget_type' => 'student',
            'taTarget_id' => $student->uId,
            'taDeadline' => now()->addDays(3),
            'taInstructions' => 'Hướng dẫn cũ',
            'taMax_attempt' => 1,
            'taIs_public' => false,
            'taCreated_at' => now(),
        ]);
    }

    public function test_assignment_modal_counts_attempts_per_student_and_per_assignment(): void
    {
        $assignment = $this->makeAssignment();
        $assignment->update(['taMax_attempt' => 5]);
        $older = $assignment->replicate();
        $older->save();
        foreach (['graded', 'auto_submitted', 'in_progress'] as $index => $status) {
            Submission::create([
                'exam_id' => $assignment->exam_id, 'user_id' => $assignment->taTarget_id,
                'assignment_id' => $assignment->taId, 'sAttempt' => $index + 1, 'sStatus' => $status,
                'sStart_time' => now(), 'sSubmit_time' => $status === 'in_progress' ? null : now(),
            ]);
        }
        Submission::create([
            'exam_id' => $assignment->exam_id, 'user_id' => $assignment->taTarget_id,
            'assignment_id' => $older->taId, 'sAttempt' => 1, 'sStatus' => 'graded',
            'sStart_time' => now(), 'sSubmit_time' => now(),
        ]);
        $items = collect($this->withHeaders($this->teacherHeader())->getJson('/api/teacher/assignments?exam_id='.$assignment->exam_id)->assertOk()->json('data'))->keyBy('taId');
        $this->assertSame(3, $items[$assignment->taId]['student_attempts'][0]['attempts_used']);
        $this->assertSame(2, $items[$assignment->taId]['student_attempts'][0]['attempts_submitted']);
        $this->assertSame(1, $items[$older->taId]['student_attempts'][0]['attempts_used']);
    }

    public function test_class_assignment_includes_each_students_attempt_count(): void
    {
        $assignment = $this->makeAssignment();
        $class = \App\Models\Classes::factory()->create(['cTeacher_id' => $this->teacher->uId]);
        $first = User::findOrFail($assignment->taTarget_id);
        $first->update(['class_id' => $class->cId]);
        $second = User::factory()->create(['uRole' => 'student', 'class_id' => $class->cId]);
        $assignment->update(['taTarget_type' => 'class', 'taTarget_id' => $class->cId, 'taMax_attempt' => 5]);
        Submission::create(['exam_id' => $assignment->exam_id, 'user_id' => $first->uId, 'assignment_id' => $assignment->taId, 'sStatus' => 'graded', 'sStart_time' => now(), 'sSubmit_time' => now(), 'sAttempt' => 1]);
        $rows = collect($this->withHeaders($this->teacherHeader())->getJson('/api/teacher/assignments?exam_id='.$assignment->exam_id)->assertOk()->json('data.0.student_attempts'))->keyBy('student_id');
        $this->assertSame(1, $rows[$first->uId]['attempts_used']);
        $this->assertSame(0, $rows[$second->uId]['attempts_used']);
    }

    public function test_teacher_cannot_reduce_the_total_below_attempts_already_started_or_set_null(): void
    {
        $assignment = $this->makeAssignment();
        $assignment->update(['taMax_attempt' => 5]);
        foreach (['graded', 'in_progress'] as $index => $status) {
            Submission::create(['exam_id' => $assignment->exam_id, 'user_id' => $assignment->taTarget_id, 'assignment_id' => $assignment->taId, 'sStatus' => $status, 'sStart_time' => now(), 'sAttempt' => $index + 1]);
        }
        $url = '/api/teacher/assignments/'.$assignment->taId;
        $this->withHeaders($this->teacherHeader())->putJson($url, ['taMax_attempt' => 1])->assertStatus(422);
        $this->withHeaders($this->teacherHeader())->putJson($url, ['taMax_attempt' => null])->assertStatus(400);
        $this->assertEquals(5, $assignment->fresh()->taMax_attempt);
        $this->withHeaders($this->teacherHeader())->putJson($url, ['taMax_attempt' => 2])->assertOk();
        $this->assertEquals(2, $assignment->fresh()->taMax_attempt);
        $this->assertEquals(2, Submission::where('assignment_id', $assignment->taId)->count());
        $this->assertDatabaseHas('submissions', ['assignment_id' => $assignment->taId, 'sStatus' => 'in_progress']);
        $this->withHeaders($this->teacherHeader())->putJson($url, ['taMax_attempt' => 5])->assertOk();
        $this->assertEquals(5, $assignment->fresh()->taMax_attempt);
    }

    /** @test */
    public function teacher_can_update_assignment_requirements()
    {
        $assignment = $this->makeAssignment();
        $newDeadline = now()->addDays(7)->format('Y-m-d H:i:s');

        $response = $this->withHeaders($this->teacherHeader())
            ->putJson("/api/teacher/assignments/{$assignment->taId}", [
                'taMax_attempt' => 3,
                'taInstructions' => 'Hướng dẫn mới',
                'taDeadline' => $newDeadline,
                'taNotify_before_minutes' => 60,
            ]);

        $response->assertStatus(200);
        $response->assertJsonPath('status', 'success');

        $fresh = TestAssignment::find($assignment->taId);
        // Trước khi fix: taMax_attempt vẫn = 1 (bị ghi nhầm sang taMax_attempts).
        $this->assertEquals(3, $fresh->taMax_attempt);
        $this->assertEquals('Hướng dẫn mới', $fresh->taInstructions);
        $this->assertEquals(60, $fresh->taNotify_before_minutes);
        $this->assertEquals(
            $newDeadline,
            $fresh->taDeadline->format('Y-m-d H:i:s')
        );
    }

    /** @test */
    public function updating_notify_minutes_resets_notified_flag()
    {
        $assignment = $this->makeAssignment();
        $assignment->taNotified_at = now();
        $assignment->save();

        $this->withHeaders($this->teacherHeader())
            ->putJson("/api/teacher/assignments/{$assignment->taId}", [
                'taNotify_before_minutes' => 30,
            ])
            ->assertStatus(200);

        // Đổi lịch nhắc → cho phép gửi lại thông báo "trước giờ".
        $this->assertNull(TestAssignment::find($assignment->taId)->taNotified_at);
    }

    /** @test */
    public function update_does_not_crash_and_returns_exam_relation()
    {
        $assignment = $this->makeAssignment();

        $response = $this->withHeaders($this->teacherHeader())
            ->putJson("/api/teacher/assignments/{$assignment->taId}", [
                'taInstructions' => 'Chỉ đổi hướng dẫn',
            ]);

        $response->assertStatus(200);
        // Response nạp được quan hệ exam (trước đây ->load('students','classes') gây lỗi).
        $response->assertJsonPath('data.exam.eId', $assignment->exam_id);
    }

    /** @test */
    public function update_rejects_invalid_max_attempt()
    {
        $assignment = $this->makeAssignment();

        $this->withHeaders($this->teacherHeader())
            ->putJson("/api/teacher/assignments/{$assignment->taId}", [
                'taMax_attempt' => 0, // min:1
            ])
            ->assertStatus(400);
    }
}
