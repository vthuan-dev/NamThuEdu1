<?php

namespace Tests\Unit;

use App\Services\IeltsScore;
use PHPUnit\Framework\TestCase;

class IeltsScoreTest extends TestCase
{
    public function test_objective_band_uses_the_teacher_table_and_preserves_blank_zero(): void
    {
        $this->assertSame(7.5, IeltsScore::objectiveBand(32, 40, true));
        $this->assertSame(0.0, IeltsScore::objectiveBand(0, 40, false));
        $this->assertSame(0.0, IeltsScore::objectiveBand(0, 40, true));
        $this->assertSame(0.0, IeltsScore::objectiveBand(0, 5, true));
        $this->assertSame(2.5, IeltsScore::objectiveBand(1, 40, true));
        $this->assertSame(3.5, IeltsScore::objectiveBand(1, 5, true));
        $this->assertNull(IeltsScore::objectiveBand(0, 0, false));
    }

    public function test_canonical_band_wins_and_each_half_band_round_trips(): void
    {
        for ($step = 0; $step <= 18; $step++) {
            $band = $step / 2.0;
            $raw = ['ielts_scores' => ['writing' => (string) $band], 'vstep_scores' => ['writing' => 10]];
            $this->assertSame($band, IeltsScore::read($raw)['writing']);
            $legacy = ['vstep_scores' => IeltsScore::compatibleScores($raw)];
            $this->assertSame($band, IeltsScore::read($legacy)['writing']);
        }
    }

    public function test_overall_distinguishes_blank_pending_and_absent_skills(): void
    {
        $this->assertSame(7.0, IeltsScore::overall(['listening' => 9, 'reading' => 9, 'writing' => 9, 'speaking' => 0]));
        $this->assertSame(6.5, IeltsScore::overall(['speaking' => 6.5]));
        $this->assertNull(IeltsScore::overall(['listening' => 9, 'writing' => null]));
    }
}
