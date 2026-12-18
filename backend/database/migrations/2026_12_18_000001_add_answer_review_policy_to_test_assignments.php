<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('test_assignments', function (Blueprint $table) {
            // Existing assignments keep their original review behavior.
            $table->boolean('taHide_answers_until_complete')->default(false);
        });
    }

    public function down(): void
    {
        Schema::table('test_assignments', function (Blueprint $table) {
            $table->dropColumn('taHide_answers_until_complete');
        });
    }
};
