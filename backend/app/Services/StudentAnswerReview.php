<?php

namespace App\Services;

use App\Models\Submission;
use App\Models\TestAssignment;
use App\Models\User;

class StudentAnswerReview
{
    public function locked(User $user, int $examId, ?Submission $submission = null): bool
    {
        if ($submission && in_array($submission->sStatus, ['draft', 'in_progress'], true)) {
            return true;
        }

        // A second assignment of the same exam must not expose the key through
        // results of an older assignment or a practice submission.
        $assignments = TestAssignment::where('exam_id', $examId)
            ->where('taHide_answers_until_complete', true)
            ->where(function ($query) use ($user, $submission) {
                $query->where(fn ($q) => $q->where('taTarget_type', 'student')->where('taTarget_id', $user->uId));
                if ($user->class_id) {
                    $query->orWhere(fn ($q) => $q->where('taTarget_type', 'class')->where('taTarget_id', $user->class_id));
                }
                if ($submission && $submission->assignment_id) {
                    $query->orWhere('taId', $submission->assignment_id);
                }
            })->get();

        foreach ($assignments as $assignment) {
            $attempts = Submission::where('user_id', $user->uId)->where('assignment_id', $assignment->taId)->get(['sId', 'sStatus']);
            if ($attempts->contains(fn ($attempt) => in_array($attempt->sStatus, ['draft', 'in_progress'], true))) {
                return true;
            }
            $limit = (int) $assignment->taMax_attempt;
            if ((!$assignment->taDeadline || now()->lte($assignment->taDeadline)) && ($limit <= 0 || $attempts->count() < $limit)) {
                return true;
            }
        }

        return false;
    }

    public function summary(Submission $submission, ?array $thptResult = null): array
    {
        $submission->loadMissing(['exam.questions', 'answers']);
        $exam = $submission->exam;
        $rows = [];
        $payload = $submission->submission_payload ?? [];
        $thptResult ??= $payload['result'] ?? [];
        if ($exam->eType === 'THPT') {
            foreach (($thptResult['correct_questions'] ?? []) as $key => $correct) {
                $answer = $payload['answers'][$key] ?? null;
                $rows[] = ['label' => 'Câu '.preg_replace('/^q/', '', $key), 'status' => $this->status($answer, $correct)];
            }
        } else {
            $answers = $submission->answers->keyBy('question_id');
            foreach ($exam->questions->sortBy('qOrder')->values() as $index => $question) {
                $answer = $answers->get($question->qId);
                $rows[] = ['label' => 'Câu '.($index + 1), 'status' => $this->status($answer->saAnswer_text ?? null, $answer->saIs_correct ?? null)];
            }
        }
        $score = (float) $submission->sScore;
        $scale = (float) ($exam->eMax_score ?: 100);
        if ($exam->eType === 'THPT') {
            $score = (float) ($thptResult['scaled_score'] ?? $score);
            $scale = (float) ($thptResult['scale_max'] ?? 10);
        } elseif (in_array($exam->eType, ['IELTS', 'VSTEP'], true)) {
            $metadata = json_decode($submission->sGemini_feedback ?? '{}', true) ?: [];
            $scale = $exam->eType === 'IELTS' ? 9 : 10;
            $score = $exam->eType === 'IELTS' ? (IeltsScore::overall(IeltsScore::read($metadata)) ?? $score / 10) : $score / 10;
        }

        return [
            'submission_id' => $submission->sId,
            'exam_title' => $exam->eTitle,
            'score' => $score,
            'scale_max' => $scale,
            'score_pending' => in_array($submission->sStatus, ['grading_subjective', 'partially_graded'], true),
            'questions' => $rows,
        ];
    }

    private function status($answer, $correct): string
    {
        if ($answer === null || $answer === '' || $answer === []) {
            return 'unanswered';
        }

        return $correct === null ? 'pending' : ((bool) $correct ? 'correct' : 'wrong');
    }

    /** Remove grading-only fields from question configuration sent to a student. */
    public static function studentQuestionConfig(array $config): array
    {
        foreach ($config as $key => $value) {
            if (is_string($key) && (preg_match('/^correct(?:_|[A-Z]|$)|^accepted(?:_|[A-Z])/', $key)
                || in_array($key, ['answer', 'answer_key', 'answerKey', 'explanation', 'qExplanation', 'aIs_correct', 'transcript', 'model_answer', 'modelAnswer', 'sample_answer', 'sampleAnswer'], true))) {
                unset($config[$key]);
                continue;
            }
            if (is_array($value)) {
                $config[$key] = self::studentQuestionConfig($value);
            }
        }

        return $config;
    }

    public function restrictedDetail(Submission $submission, ?array $thptResult = null): array
    {
        $submission->loadMissing('exam');

        return array_merge($submission->only(['sId', 'sStatus', 'sScore', 'sSubmit_time', 'sStart_time', 'exam_id', 'assignment_id']), [
            'exam' => $submission->exam->only(['eId', 'eTitle', 'eType', 'eSkill', 'eScope', 'eTotal_score']),
            'answer_review_locked' => true,
            'review_summary' => $this->summary($submission, $thptResult),
        ]);
    }
}
