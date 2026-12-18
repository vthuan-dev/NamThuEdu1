import { Link } from 'react-router';
import { LockKeyhole } from 'lucide-react';

export type ReviewSummary = {
  submission_id: number;
  exam_title: string;
  score: number;
  scale_max: number;
  score_pending?: boolean;
  questions: { label: string; status: 'correct' | 'wrong' | 'unanswered' | 'pending' }[];
};

const labels = { correct: 'Đúng', wrong: 'Sai', unanswered: 'Bỏ trống', pending: 'Chờ chấm' };
const colors = { correct: 'bg-emerald-50 text-emerald-800', wrong: 'bg-rose-50 text-rose-800', unanswered: 'bg-slate-100 text-slate-600', pending: 'bg-amber-50 text-amber-800' };

export function LockedAnswerReview({ summary }: { summary: ReviewSummary }) {
  const questions = summary.questions ?? [];
  return (
    <main className="max-w-3xl mx-auto px-4 py-10 space-y-5">
      <Link to="/hoc-vien/bai-tap" className="text-sm font-semibold text-violet-700">← Về bài tập</Link>
      <section className="bg-white rounded-2xl border border-slate-200 p-6 text-center">
        <p className="text-sm text-slate-500">Kết quả bài làm</p>
        <h1 className="font-bold text-xl mt-2">{summary.exam_title}</h1>
        <p className="text-5xl font-bold text-violet-700 my-5">{summary.score}<span className="text-xl text-slate-400">/{summary.scale_max}</span></p>
        {summary.score_pending && <p className="text-sm text-amber-700 mb-3">Điểm tạm thời · đang chờ chấm đầy đủ</p>}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {(Object.keys(labels) as (keyof typeof labels)[]).map(status => <div key={status} className={`rounded-lg p-3 ${colors[status]}`}><div className="font-bold text-lg">{questions.filter(q => q.status === status).length}</div><div className="text-sm">{labels[status]}</div></div>)}
        </div>
      </section>
      <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 flex gap-3 text-sm text-amber-900"><LockKeyhole className="w-5 h-5 shrink-0" /><p>Đáp án chi tiết và lời giải sẽ được mở sau khi hoàn thành tất cả lượt làm hoặc hết hạn bài tập.</p></div>
      <section className="bg-white rounded-2xl border border-slate-200 p-5">
        <h2 className="font-semibold mb-4">Tổng quan từng câu</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {questions.map((q, index) => <div key={index} className={`rounded-lg p-3 text-center text-sm ${colors[q.status]}`}><div className="font-semibold">{q.label}</div><div>{labels[q.status]}</div></div>)}
        </div>
      </section>
      <Link to="/hoc-vien/bai-tap" className="block bg-violet-600 text-white rounded-xl py-3 text-center font-semibold">Quay lại danh sách bài tập</Link>
    </main>
  );
}
