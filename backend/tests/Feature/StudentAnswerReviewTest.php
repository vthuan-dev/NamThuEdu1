<?php

namespace Tests\Feature;

use App\Models\Exam;
use App\Models\Question;
use App\Models\Submission;
use App\Models\SubmissionAnswer;
use App\Models\TestAssignment;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class StudentAnswerReviewTest extends TestCase
{
    use RefreshDatabase;

    /** @dataProvider assignedExamTypes */
    public function test_shared_result_api_never_serializes_locked_keys_for_any_student_group(string $type, string $ageGroup): void
    {
        $teacher = User::factory()->create(['uRole' => 'teacher']);
        $student = User::factory()->create(['uRole' => 'student', 'age_group' => $ageGroup]);
        $exam = Exam::create(['eTeacher_id' => $teacher->uId, 'eTitle' => 'Locked result', 'eType' => $type, 'eSkill' => 'reading', 'eStatus' => 'published']);
        $question = Question::create(['exam_id' => $exam->eId, 'qType' => 'multiple_choice', 'qContent' => 'Question', 'qData' => ['correct_answer' => 'SECRET_KEY'], 'qPoints' => 1]);
        $assignment = TestAssignment::create(['exam_id' => $exam->eId, 'taTarget_type' => 'student', 'taTarget_id' => $student->uId, 'taMax_attempt' => 2, 'taDeadline' => now()->addDay(), 'taHide_answers_until_complete' => true]);
        $submission = Submission::create(['exam_id' => $exam->eId, 'user_id' => $student->uId, 'assignment_id' => $assignment->taId, 'sStatus' => 'graded', 'sSubmit_time' => now(), 'sStart_time' => now(), 'sAttempt' => 1, 'sScore' => 100]);
        SubmissionAnswer::create(['submission_id' => $submission->sId, 'question_id' => $question->qId, 'saAnswer_text' => 'A', 'saIs_correct' => true]);
        $this->actingAs($student, 'sanctum');
        $this->getJson('/api/student/submissions/'.$submission->sId)->assertOk()->assertJsonPath('data.review_summary.questions.0.status', 'correct')->assertDontSee('SECRET_KEY');
        $this->getJson('/api/student/submissions/'.$submission->sId.'/answers')->assertOk()->assertDontSee('SECRET_KEY');
    }

    public function assignedExamTypes(): array
    {
        return [['GENERAL', 'teens'], ['VSTEP', 'adults'], ['STARTERS', 'kids'], ['MOVERS', 'kids'], ['FLYERS', 'kids']];
    }

    public function test_thpt_start_resume_and_review_do_not_expose_the_snapshot_key_until_unlocked(): void
    {
        $teacher = User::factory()->create(['uRole' => 'teacher']);
        $student = User::factory()->create(['uRole' => 'student', 'age_group' => 'teens']);
        $exam = Exam::create(['eTeacher_id' => $teacher->uId, 'eTitle' => 'THPT lock', 'eType' => 'THPT', 'eSkill' => 'mixed', 'eStatus' => 'published', 'eDuration_minutes' => 10, 'thpt_config' => [
            'scale_max' => 10, 'total_duration_minutes' => 10, 'sections' => [[
                'id' => 's1', 'type' => 'mc_questions', 'title' => 'Grammar', 'points_per_question' => 1,
                'items' => [['question_number' => 1, 'prompt' => 'Question', 'options' => [['id' => 'A', 'text' => 'First'], ['id' => 'B', 'text' => 'Second']], 'correct_id' => 'B', 'explanation' => 'SECRET_EXPLANATION']],
            ]],
        ]]);
        $assignment = TestAssignment::create(['exam_id' => $exam->eId, 'taTarget_type' => 'student', 'taTarget_id' => $student->uId, 'taDeadline' => now()->addDay(), 'taMax_attempt' => 2, 'taHide_answers_until_complete' => true]);
        $this->actingAs($student, 'sanctum');
        $base = '/api/student/thpt-exams/'.$exam->eId;
        $first = $this->postJson($base.'/start', ['assignment_id' => $assignment->taId])->assertOk()->assertDontSee('correct_id')->assertDontSee('SECRET_EXPLANATION');
        $sid = $first->json('data.submission_id');
        $this->postJson($base.'/start', ['assignment_id' => $assignment->taId])->assertOk()->assertDontSee('correct_id');
        $this->assertSame('B', Submission::findOrFail($sid)->submission_payload['exam_snapshot']['config']['sections'][0]['items'][0]['correct_id']);
        $this->postJson($base.'/submit', ['submission_id' => $sid, 'answers' => ['q1' => 'A'], 'final' => true])->assertOk();
        $url = '/api/student/thpt-submissions/'.$sid.'/result';
        $this->getJson($url)->assertOk()->assertJsonPath('data.answer_review_locked', true)->assertJsonPath('data.review_summary.questions.0.status', 'wrong')->assertDontSee('correct_id')->assertDontSee('SECRET_EXPLANATION');
        $this->getJson('/api/student/submissions/'.$sid)->assertOk()->assertDontSee('SECRET_EXPLANATION');
        $assignment->update(['taHide_answers_until_complete' => false]);
        $this->getJson($url)->assertOk()->assertJsonPath('data.result.correct_answers.q1', 'B');
    }

    public function test_answer_key_stays_hidden_until_the_last_attempt_is_submitted_or_teacher_disables_policy(): void
    {
        $teacher = User::factory()->create(['uRole' => 'teacher']);
        $student = User::factory()->create(['uRole' => 'student', 'age_group' => 'adults']);
        $exam = Exam::create(['eTeacher_id' => $teacher->uId, 'eTitle' => 'Review policy', 'eType' => 'IELTS', 'eSkill' => 'reading', 'eStatus' => 'published']);
        $question = Question::create(['exam_id' => $exam->eId, 'qSkill' => 'reading', 'qSection' => 'reading', 'qType' => 'short_answer', 'qContent' => 'Question', 'qData' => ['correct_answer' => 'SECRET_KEY'], 'qExplanation' => 'SECRET_EXPLANATION', 'qPoints' => 1]);
        $assignment = TestAssignment::create(['exam_id' => $exam->eId, 'taTarget_type' => 'student', 'taTarget_id' => $student->uId, 'taMax_attempt' => 2, 'taDeadline' => now()->addDay(), 'taHide_answers_until_complete' => true]);
        $first = Submission::create(['exam_id' => $exam->eId, 'user_id' => $student->uId, 'assignment_id' => $assignment->taId, 'sStatus' => 'graded', 'sStart_time' => now(), 'sSubmit_time' => now(), 'sScore' => 0, 'sAttempt' => 1]);
        SubmissionAnswer::create(['submission_id' => $first->sId, 'question_id' => $question->qId, 'saAnswer_text' => 'wrong', 'saIs_correct' => false]);
        $this->actingAs($student, 'sanctum');
        $path = '/api/student/submissions/'.$first->sId;
        foreach ([$path, $path.'/answers'] as $url) {
            $this->getJson($url)->assertOk()->assertJsonPath('data.answer_review_locked', true)->assertJsonPath('data.review_summary.questions.0.status', 'wrong')->assertDontSee('SECRET_KEY')->assertDontSee('SECRET_EXPLANATION');
        }
        $last = Submission::create(['exam_id' => $exam->eId, 'user_id' => $student->uId, 'assignment_id' => $assignment->taId, 'sStatus' => 'in_progress', 'sStart_time' => now(), 'sAttempt' => 2]);
        $this->getJson($path)->assertJsonPath('data.answer_review_locked', true);
        $last->update(['sStatus' => 'graded', 'sSubmit_time' => now()]);
        $this->getJson($path)->assertOk()->assertSee('SECRET_KEY');
        $assignment->update(['taMax_attempt' => 3]);
        $this->getJson($path)->assertJsonPath('data.answer_review_locked', true);
        $assignment->update(['taHide_answers_until_complete' => false]);
        $this->getJson($path)->assertOk()->assertSee('SECRET_KEY');
        $assignment->update(['taHide_answers_until_complete' => true, 'taDeadline' => now()->subMinute()]);
        $this->getJson($path)->assertOk()->assertSee('SECRET_KEY');
    }
}
