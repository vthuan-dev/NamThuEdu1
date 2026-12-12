<?php

namespace App\Services;

use App\Models\Submission;

class IeltsScore
{
    public const SKILLS = ['listening', 'reading', 'writing', 'speaking'];

    public static function band(float $value): float
    {
        return round(max(0, min(9, $value)) * 2) / 2;
    }

    public static function objectiveBand(int $correct, int $total, bool $answered): ?float
    {
        if ($total === 0) {
            return null;
        }
        if (!$answered || $correct <= 0) {
            return 0.0;
        }
        foreach ([975 => 9, 925 => 8.5, 875 => 8, 800 => 7.5, 725 => 7, 650 => 6.5, 575 => 6,
            500 => 5.5, 400 => 5, 325 => 4.5, 250 => 4, 175 => 3.5, 100 => 3] as $threshold => $band) {
            if ($correct * 1000 >= $threshold * $total) {
                return $band;
            }
        }

        return 2.5;
    }

    public static function initial(Submission $submission, bool $hasWriting, bool $hasSpeaking): array
    {
        $answers = $submission->answers->keyBy('question_id');
        $questions = $submission->exam->questions->groupBy(
            fn ($question) => strtolower($question->qSkill ?: $question->qSection ?? '')
        );
        $scores = [];
        foreach (self::SKILLS as $skill) {
            $section = $questions->get($skill);
            if (!$section || $section->isEmpty()) {
                continue;
            }
            if ($skill === 'writing' || $skill === 'speaking') {
                $hasContent = $skill === 'writing' ? $hasWriting : $hasSpeaking;
                $scores[$skill] = $hasContent ? null : 0.0;
                continue;
            }
            $sectionAnswers = $section->map(fn ($question) => $answers->get($question->qId));
            $scores[$skill] = self::objectiveBand(
                $sectionAnswers->filter(fn ($answer) => (bool) ($answer->saIs_correct ?? false))->count(),
                $section->count(),
                $sectionAnswers->contains(fn ($answer) => trim((string) ($answer->saAnswer_text ?? '')) !== '')
            );
        }

        return $scores;
    }

    public static function read(array $metadata): array
    {
        $canonical = is_array($metadata['ielts_scores'] ?? null) ? $metadata['ielts_scores'] : [];
        $legacyScores = is_array($metadata['vstep_scores'] ?? null) ? $metadata['vstep_scores'] : [];
        $bands = [];
        foreach (self::SKILLS as $skill) {
            $band = $canonical[$skill] ?? null;
            $legacy = $legacyScores[$skill] ?? null;
            if (is_numeric($band)) {
                $bands[$skill] = self::band((float) $band);
            } elseif (array_key_exists($skill, $canonical)) {
                $bands[$skill] = null;
            } elseif (is_numeric($legacy)) {
                $bands[$skill] = self::band((float) $legacy * 0.9);
            }
        }

        return $bands;
    }

    public static function overall(array $bands): ?float
    {
        return $bands && !in_array(null, $bands, true) ? self::band(array_sum($bands) / count($bands)) : null;
    }

    public static function compatibleScores(array $metadata): array
    {
        $scores = is_array($metadata['vstep_scores'] ?? null) ? $metadata['vstep_scores'] : [];
        foreach (self::read($metadata) as $skill => $band) {
            $scores[$skill] = $band === null ? null : round($band / 9 * 10, 4);
        }

        return $scores;
    }
}
