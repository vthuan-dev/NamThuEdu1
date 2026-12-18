import { useEffect, useMemo, useRef, useState } from "react";
import {
  X, Search, CalendarClock, CalendarCheck, Bell, Send, Loader2,
  Check, Users, FileText, MessageSquare, RotateCcw, ChevronRight,
  MapPin, Mail, Phone, CalendarDays, GraduationCap, UserRound, Globe,
  AlertTriangle,
} from "lucide-react";
import { api } from "../../../../services/api";
import { getAssetUrl } from "../../../../utils/apiConfig";
import { useToastContext } from "../../../../contexts/ToastContext";
import { ManageAssignmentsModal } from "./ManageAssignmentsModal";

/** Đề được chọn để giao (rút gọn từ Ngân hàng đề). */
export interface AssignExam {
  eId: number;
  eTitle: string;
  eType?: string;
  /** Nhóm tuổi đề nhắm tới: kids | teens | adults | all. Quy tắc: chỉ giao
   *  cho học viên cùng nhóm. 'all' = giao cho mọi nhóm. */
  ageGroup?: string;
  /** Thời lượng làm bài (phút). Dùng để tính hạn chót tối thiểu: học viên phải
   *  có đủ thời gian làm hết đề trước khi hết hạn, nếu không thì giao đề mà
   *  không ai kịp làm. */
  durationMinutes?: number | null;
}

interface StudentItem {
  id: string;
  name: string;
  phone?: string;
  className?: string;
  avatarUrl?: string | null;
  ageGroup?: string | null;
  email?: string | null;
  address?: string | null;
  createdAt?: string | null;
  classId?: string | null;
}

/** Lớp mà giáo viên đang quản lý (chủ lớp hoặc đồng quản lý). */
interface ClassItem {
  id: string;
  name: string;
  studentCount: number;
  ageGroup?: string | null;
  isOwner?: boolean;
}

/** Chế độ giao: theo lớp · từng cá nhân · tất cả học viên. */
type AssignMode = "class" | "student" | "all";

interface AssignModalProps {
  open: boolean;
  exams: AssignExam[];
  onClose: () => void;
  onAssigned: () => void;
}

const NOTIFY_PRESETS = [
  { value: 0, label: "Không" },
  { value: 15, label: "15 phút" },
  { value: 30, label: "30 phút" },
  { value: 60, label: "1 giờ" },
  { value: 1440, label: "1 ngày" },
];

const ATTEMPT_PRESETS = [1, 2, 3, 5];

const AGE_GROUP_LABEL: Record<string, string> = {
  kids: "Trẻ em",
  teens: "Thiếu niên",
  adults: "Người lớn",
};

function initials(name: string) {
  const w = name.trim().split(/\s+/);
  return (w.length >= 2 ? w[w.length - 1] : w[0]).substring(0, 2).toUpperCase();
}

/** Khoảng dư sau thời lượng đề, để học viên còn kịp vào và nộp. */
const DEADLINE_BUFFER_MINUTES = 10;

/**
 * Đổi Date → chuỗi cho <input type="datetime-local">.
 *
 * KHÔNG dùng toISOString(): nó đổi sang UTC nên với giờ Việt Nam (UTC+7) sẽ ra
 * sớm hơn 7 tiếng, khiến ô lịch chặn sai và giáo viên không chọn được giờ hợp lệ.
 */
function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function addMinutes(d: Date, minutes: number): Date {
  return new Date(d.getTime() + minutes * 60_000);
}

/**
 * AssignModal — Giao 1 hoặc nhiều đề cho học viên (không còn khái niệm lớp).
 * Thiết kế trung tính, tối giản: slate/white, 1 accent indigo cho hành động chính.
 * Layout 2 cột: trái = chọn học viên, phải = cấu hình lịch & tuỳ chọn.
 */
export function AssignModal({ open, exams, onClose, onAssigned }: AssignModalProps) {
  const toast = useToastContext();

  const [students, setStudents] = useState<StudentItem[]>([]);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Chế độ giao + danh sách lớp giáo viên quản lý
  const [mode, setMode] = useState<AssignMode>("class");
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [loadingClasses, setLoadingClasses] = useState(false);
  const [selectedClasses, setSelectedClasses] = useState<Set<string>>(new Set());
  const [expandedClasses, setExpandedClasses] = useState<Set<string>>(new Set());

  const [startTime, setStartTime] = useState("");
  const [deadline, setDeadline] = useState("");
  const [maxAttempts, setMaxAttempts] = useState(1);
  const [hideAnswers, setHideAnswers] = useState(true);
  const [notifyBefore, setNotifyBefore] = useState(30);
  const [instructions, setInstructions] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // Quản lý/sửa các lần đã giao (chỉ khả dụng khi giao đúng 1 đề).
  const [showManage, setShowManage] = useState(false);

  // Hover card kiểu Facebook: hiển thị thông tin học viên khi rê vào avatar.
  const [hovered, setHovered] = useState<{ student: StudentItem; x: number; y: number } | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showCard = (student: StudentItem, el: HTMLElement) => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => {
      const r = el.getBoundingClientRect();
      // Đặt thẻ bên TRÁI avatar (card rộng ~256px).
      setHovered({ student, x: r.left - 256 - 12, y: r.top });
    }, 220);
  };
  const hideCard = () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    setHovered(null);
  };

  useEffect(() => {
    if (!open) return;
    setLoadingStudents(true);
    api.get("/teacher/students?paginate=false")
      .then((res: any) => {
        const raw = res?.data?.data;
        const arr = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : [];
        setStudents(arr.map((s: any) => ({
          id: String(s.uId ?? s.id),
          name: s.uName ?? s.name ?? "—",
          phone: s.uPhone ?? s.phone,
          className: s.class_name ?? s.className,
          avatarUrl: s.avatar_url ?? s.avatarUrl ?? null,
          ageGroup: s.age_group ?? s.ageGroup ?? null,
          email: s.uEmail ?? s.email ?? null,
          address: s.uAddress ?? s.address ?? null,
          createdAt: s.uCreated_at ?? s.createdAt ?? null,
          classId: s.class_id ? String(s.class_id) : null,
        })));
      })
      .catch(() => setStudents([]))
      .finally(() => setLoadingStudents(false));
  }, [open]);

  // Lấy danh sách lớp giáo viên đang quản lý (chủ lớp + đồng quản lý)
  useEffect(() => {
    if (!open) return;
    setLoadingClasses(true);
    api.get("/teacher/classes")
      .then((res: any) => {
        const raw = res?.data?.data ?? res?.data ?? [];
        const arr = Array.isArray(raw) ? raw : [];
        setClasses(arr.map((c: any) => ({
          id: String(c.cId ?? c.id),
          name: c.cName ?? c.name ?? "Lớp",
          studentCount: c.current_student_count ?? c.student_count ?? 0,
          ageGroup: c.age_group ?? null,
          isOwner: c.is_owner ?? true,
        })));
      })
      .catch(() => setClasses([]))
      .finally(() => setLoadingClasses(false));
  }, [open]);

  useEffect(() => {
    if (!open) {
      setSelected(new Set());
      setSelectedClasses(new Set());
      setExpandedClasses(new Set());
      setMode("class");
      setSearch("");
      setStartTime("");
      setDeadline("");
      setMaxAttempts(1);
      setHideAnswers(true);
      setNotifyBefore(30);
      setInstructions("");
    }
  }, [open]);

  // Nhóm tuổi bắt buộc theo đề được giao. Nếu mọi đề cùng 1 nhóm cụ thể
  // (kids/teens/adults) → chỉ học viên nhóm đó. Nếu đề 'all' hoặc trộn nhiều
  // nhóm khác nhau → không ép (giao cho mọi học viên).
  const requiredAgeGroup = useMemo(() => {
    const groups = new Set(
      exams
        .map((e) => e.ageGroup)
        .filter((g): g is string => !!g && g !== "all"),
    );
    return groups.size === 1 ? [...groups][0] : null;
  }, [exams]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return students.filter((s) => {
      const matchSearch =
        s.name.toLowerCase().includes(q) || (s.phone ?? "").includes(q);
      // Quy tắc nhóm tuổi: học viên có age_group khác nhóm đề → ẩn.
      // Học viên chưa set age_group (null) vẫn cho hiện (linh hoạt, không chặn cứng).
      const matchGroup =
        !requiredAgeGroup || !s.ageGroup || s.ageGroup === requiredAgeGroup;
      return matchSearch && matchGroup;
    });
  }, [students, search, requiredAgeGroup]);

  const allFilteredSelected = filtered.length > 0 && filtered.every((s) => selected.has(s.id));

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const toggleAll = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) filtered.forEach((s) => next.delete(s.id));
      else filtered.forEach((s) => next.add(s.id));
      return next;
    });

  // ── Lớp: lọc theo nhóm tuổi đề + toggle chọn ──
  const filteredClasses = useMemo(() => {
    const q = search.toLowerCase();
    return classes.filter((c) => {
      if ((c.studentCount || 0) <= 0) return false; // ẩn lớp chưa có học viên
      const matchSearch = c.name.toLowerCase().includes(q);
      const matchGroup = !requiredAgeGroup || !c.ageGroup || c.ageGroup === requiredAgeGroup;
      return matchSearch && matchGroup;
    });
  }, [classes, search, requiredAgeGroup]);

  const allClassesSelected = filteredClasses.length > 0 && filteredClasses.every((c) => selectedClasses.has(c.id));

  const toggleClass = (id: string) =>
    setSelectedClasses((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const toggleAllClasses = () =>
    setSelectedClasses((prev) => {
      const next = new Set(prev);
      if (allClassesSelected) filteredClasses.forEach((c) => next.delete(c.id));
      else filteredClasses.forEach((c) => next.add(c.id));
      return next;
    });

  // Số học viên ước tính theo chế độ (hiển thị ở footer)
  const targetSummary = useMemo(() => {
    if (mode === "class") {
      const count = filteredClasses
        .filter((c) => selectedClasses.has(c.id))
        .reduce((s, c) => s + (c.studentCount || 0), 0);
      return { units: selectedClasses.size, students: count };
    }
    if (mode === "all") {
      return { units: filtered.length, students: filtered.length };
    }
    return { units: selected.size, students: selected.size };
  }, [mode, filteredClasses, selectedClasses, filtered, selected]);

  const hasTarget =
    mode === "class" ? selectedClasses.size > 0
      : mode === "all" ? filtered.length > 0
      : selected.size > 0;

  // ── GIỚI HẠN LỊCH ───────────────────────────────────────────────────────
  // Trước đây hai ô lịch không có min/max nên giáo viên chọn được cả ngày đã
  // qua, và hạn chót chỉ cần lớn hơn giờ mở 1 phút là hợp lệ — nghĩa là giao
  // được một đề 40 phút với hạn chót sau 5 phút, không ai kịp làm.
  //
  // Thời lượng lấy theo đề DÀI NHẤT: giao nhiều đề một lượt thì hạn chót phải
  // đủ cho đề nặng nhất, không phải đề đầu tiên.
  const examMinutes = useMemo(() => {
    const list = exams
      .map((e) => e.durationMinutes)
      .filter((m): m is number => typeof m === "number" && m > 0);
    return list.length > 0 ? Math.max(...list) : 0;
  }, [exams]);

  // Mốc "bây giờ" chốt lúc mở modal. Không dùng new Date() trực tiếp trong
  // render: mỗi lần render ra một giá trị khác nên min của ô lịch nhảy liên
  // tục, và giá trị giáo viên vừa chọn có thể bị chính nó làm cho không hợp lệ.
  const [now, setNow] = useState<Date>(() => new Date());
  useEffect(() => {
    if (open) setNow(new Date());
  }, [open]);

  const minStart = useMemo(() => toLocalInput(now), [now]);

  /**
   * Hạn chót tối thiểu = (giờ mở làm bài, hoặc bây giờ nếu để trống)
   *                      + thời lượng đề + khoảng dư.
   */
  const minDeadline = useMemo(() => {
    const base = startTime && !Number.isNaN(new Date(startTime).getTime())
      ? new Date(startTime)
      : now;
    return toLocalInput(addMinutes(base, examMinutes + DEADLINE_BUFFER_MINUTES));
  }, [startTime, now, examMinutes]);

  /** Hạn chót đang sớm hơn mức tối thiểu → chặn giao. */
  const deadlineTooEarly = Boolean(
    deadline &&
      !Number.isNaN(new Date(deadline).getTime()) &&
      new Date(deadline).getTime() < new Date(minDeadline).getTime(),
  );

  /** Giờ mở làm bài nằm trong quá khứ. */
  const startInPast = Boolean(
    startTime &&
      !Number.isNaN(new Date(startTime).getTime()) &&
      new Date(startTime).getTime() < now.getTime(),
  );

  const scheduleInvalid = deadlineTooEarly || startInPast;
  const canSubmit =
    exams.length > 0 && hasTarget && !!deadline && !scheduleInvalid && !submitting;

  /** Các điều kiện còn thiếu để bật nút "Giao bài" — hiện warning cam. */
  const missingRequirements = useMemo(() => {
    const items: string[] = [];
    if (exams.length === 0) {
      items.push("Chưa chọn đề thi để giao.");
    }
    if (!hasTarget) {
      if (mode === "class") {
        items.push("Chưa chọn lớp nhận đề (tab Lớp học).");
      } else if (mode === "student") {
        items.push("Chưa chọn học viên nhận đề (tab Cá nhân).");
      } else {
        items.push("Không có học viên phù hợp để giao (tab Tất cả).");
      }
    }
    if (!deadline) {
      items.push("Chưa đặt hạn chót làm bài (bắt buộc)." );
    }
    if (startInPast) {
      items.push("Thời điểm mở làm bài đang ở quá khứ.");
    }
    if (deadlineTooEarly) {
      // Nói rõ con số, vì giáo viên không có cách nào tự đoán ra mức tối thiểu.
      items.push(
        examMinutes > 0
          ? `Hạn chót quá sớm: đề dài ${examMinutes} phút, cần thêm ${DEADLINE_BUFFER_MINUTES} phút dự phòng.`
          : "Hạn chót phải sau thời điểm mở làm bài.",
      );
    }
    return items;
  }, [exams.length, hasTarget, mode, deadline, startInPast, deadlineTooEarly, examMinutes]);

  const handleSubmit = async () => {
    if (!canSubmit) {
      if (missingRequirements.length > 0) {
        toast.warning(missingRequirements[0]);
      }
      return;
    }
    setSubmitting(true);

    // Xác định targets theo chế độ giao
    let targets: { type: "class" | "student"; id: number }[] = [];
    if (mode === "class") {
      targets = Array.from(selectedClasses).map((id) => ({ type: "class" as const, id: Number(id) }));
    } else if (mode === "all") {
      targets = filtered.map((s) => ({ type: "student" as const, id: Number(s.id) }));
    } else {
      targets = Array.from(selected).map((id) => ({ type: "student" as const, id: Number(id) }));
    }

    const payload: Record<string, unknown> = {
      targets,
      taDeadline: deadline,
      taStart_time: startTime || null,
      taNotify_before_minutes: notifyBefore || null,
      taInstructions: instructions || null,
      taMax_attempt: maxAttempts,
            taHide_answers_until_complete: hideAnswers,
    };

    let ok = 0;
    let fail = 0;
    // Lý do bị bỏ qua, gom từ data.errors của backend.
    const skipReasons: string[] = [];

    for (const exam of exams) {
      try {
        const res = await api.post("/teacher/assignments/bulk", { ...payload, exam_id: exam.eId });

        // PHẢI đọc success_count, không được chỉ dựa vào "request không ném lỗi".
        // Backend bỏ qua từng target lệch age_group rồi vẫn trả 2xx khi giao được
        // một phần — nếu chỉ đếm theo exception thì giáo viên thấy toast thành
        // công trong khi một số học viên không hề nhận được đề.
        const data = res?.data?.data ?? {};
        const successCount = Number(data.success_count ?? 0);
        const errors: string[] = Array.isArray(data.errors) ? data.errors : [];

        if (successCount > 0) {
          ok++;
        } else {
          fail++;
        }
        skipReasons.push(...errors);
      } catch (e: any) {
        fail++;
        const msg = e?.response?.data?.message;
        if (msg) skipReasons.push(msg);
      }
    }

    setSubmitting(false);
    if (ok > 0) {
      const targetLabel =
        mode === "class" ? `${selectedClasses.size} lớp`
          : `${targetSummary.students} học viên`;
      toast.success(
        `Đã giao ${ok} đề cho ${targetLabel}` + (fail ? ` (${fail} đề lỗi)` : ""),
      );
      // Có target bị bỏ qua thì phải nói ra — thường là lệch nhóm tuổi, và giáo
      // viên không có cách nào tự đoán được.
      if (skipReasons.length > 0) {
        toast.warning(skipReasons[0]);
      }
      onAssigned();
      onClose();
    } else {
      // Hiện đúng lý do backend trả về thay vì câu chung chung.
      toast.error(skipReasons[0] ?? "Giao bài thất bại. Vui lòng thử lại.");
    }
  };

  if (!open) return null;

  const labelCls = "text-[13px] font-medium text-slate-700";
  const inputCls =
    "w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white text-slate-800 focus:outline-none focus:border-slate-400 focus:ring-1 focus:ring-slate-300 transition-colors";

  const fmtJoined = (d?: string | null) => {
    if (!d) return null;
    const date = new Date(d);
    if (isNaN(date.getTime())) return null;
    return date.toLocaleDateString("vi-VN", { day: "2-digit", month: "long", year: "numeric" });
  };

  return (
    <>
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/30 backdrop-blur-[2px] animate-fadeIn"
      onMouseDown={onClose}
    >
      <div
        className="bg-white rounded-xl shadow-xl ring-1 ring-slate-200 w-full max-w-3xl max-h-[88vh] overflow-hidden flex flex-col animate-slideUp"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header — nền indigo dịu, là điểm nhấn chính */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-indigo-100 bg-gradient-to-r from-indigo-50 to-slate-50">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-indigo-600 flex items-center justify-center shrink-0 shadow-sm shadow-indigo-200 transition-transform duration-200 hover:scale-105">
              <Send className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-slate-900 leading-tight">Giao bài cho học viên</h2>
              <p className="text-xs text-slate-500 truncate">
                {exams.length === 1 ? exams[0].eTitle : `${exams.length} đề được chọn`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {exams.length === 1 && (
              <button
                type="button"
                onClick={() => setShowManage(true)}
                title="Xem & chỉnh sửa các lần đã giao đề này"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-indigo-700 bg-white ring-1 ring-indigo-100 hover:bg-indigo-50 transition-colors"
              >
                <FileText className="w-3.5 h-3.5" /> Bài đã giao
              </button>
            )}
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-white hover:text-slate-700 hover:rotate-90 transition-all duration-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body — 2 cột */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 md:grid-cols-2">
          {/* Cột trái: chọn học viên — nền xám rất nhạt để tách khỏi cột cấu hình */}
          <div className="border-b md:border-b-0 md:border-r border-slate-200 flex flex-col min-h-[320px] bg-slate-50/50">
            <div className="px-5 pt-4 pb-3 space-y-3">
              {exams.length > 1 && (
                <div className="flex flex-wrap gap-1.5">
                  {exams.map((e) => (
                    <span key={e.eId} className="inline-flex items-center gap-1 px-2 py-0.5 bg-indigo-50 text-indigo-600 rounded text-[11px] font-medium ring-1 ring-indigo-100">
                      <FileText className="w-3 h-3" />{e.eTitle}
                    </span>
                  ))}
                </div>
              )}

              {/* Tabs chọn chế độ giao */}
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                {([
                  { key: "class", label: "Lớp học", icon: GraduationCap },
                  { key: "student", label: "Cá nhân", icon: UserRound },
                  { key: "all", label: "Tất cả", icon: Globe },
                ] as const).map((t) => {
                  const active = mode === t.key;
                  return (
                    <button
                      key={t.key}
                      onClick={() => setMode(t.key)}
                      className={`flex items-center justify-center gap-1.5 py-1.5 rounded-md text-[12.5px] font-medium transition-all duration-150 ${
                        active ? "bg-white text-indigo-700 shadow-sm ring-1 ring-slate-200" : "text-slate-500 hover:text-slate-700"
                      }`}
                    >
                      <t.icon className="w-3.5 h-3.5" /> {t.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between">
                <span className={labelCls}>
                  {mode === "class" ? "Lớp học của tôi" : mode === "all" ? "Tất cả học viên" : "Học viên"}
                  {mode === "class" && selectedClasses.size > 0 && (
                    <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 text-[11px] font-semibold">
                      {selectedClasses.size}
                    </span>
                  )}
                  {mode === "student" && selected.size > 0 && (
                    <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 text-[11px] font-semibold">
                      {selected.size}
                    </span>
                  )}
                </span>
                {mode === "class" && filteredClasses.length > 0 && (
                  <button onClick={toggleAllClasses} className="text-xs font-medium text-indigo-600 hover:text-indigo-700 hover:underline transition-colors">
                    {allClassesSelected ? "Bỏ chọn" : "Chọn tất cả"}
                  </button>
                )}
                {mode === "student" && filtered.length > 0 && (
                  <button onClick={toggleAll} className="text-xs font-medium text-indigo-600 hover:text-indigo-700 hover:underline transition-colors">
                    {allFilteredSelected ? "Bỏ chọn" : "Chọn tất cả"}
                  </button>
                )}
              </div>

              {requiredAgeGroup && (
                <p className="text-[11px] text-slate-500 bg-amber-50 border border-amber-100 rounded-md px-2 py-1.5">
                  Chỉ hiển thị {mode === "class" ? "lớp" : "học viên"} nhóm{" "}
                  <span className="font-semibold text-amber-700">{AGE_GROUP_LABEL[requiredAgeGroup] ?? requiredAgeGroup}</span>{" "}
                  — đúng nhóm tuổi của đề.
                </p>
              )}

              {mode !== "all" && (
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type="text"
                    placeholder={mode === "class" ? "Tìm lớp..." : "Tìm theo tên hoặc SĐT..."}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className={`${inputCls} pl-9`}
                  />
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto px-2 pb-2">
              {/* ── Chế độ LỚP HỌC: chọn lớp mình quản lý ── */}
              {mode === "class" && (
                loadingClasses ? (
                  <div className="flex items-center justify-center py-12">
                    <Loader2 className="w-5 h-5 animate-spin text-slate-300" />
                  </div>
                ) : filteredClasses.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-12 text-center px-4">
                    <GraduationCap className="w-8 h-8 text-slate-200 mb-2" />
                    <p className="text-sm text-slate-400">
                      Chưa có lớp nào{requiredAgeGroup ? " phù hợp nhóm tuổi của đề" : ""}.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-0.5">
                    {filteredClasses.map((c) => {
                      const sel = selectedClasses.has(c.id);
                      const isExpanded = expandedClasses.has(c.id);
                      const classStudents = students.filter((s) => s.classId === c.id);

                      return (
                        <div key={c.id} className="space-y-1">
                          <div
                            className={`group w-full flex items-center justify-between px-3 py-2 rounded-lg transition-all duration-200 ${
                              sel ? "bg-white ring-1 ring-indigo-200 shadow-sm" : "hover:bg-white hover:shadow-sm"
                            }`}
                          >
                            {/* Phần click chọn lớp */}
                            <button
                              type="button"
                              onClick={() => toggleClass(c.id)}
                              className="flex-1 flex items-center gap-2.5 text-left"
                            >
                              <span
                                className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-all ${
                                  sel ? "bg-indigo-600 border-indigo-600" : "border-slate-300 bg-white group-hover:border-indigo-400"
                                }`}
                              >
                                <Check className={`w-3 h-3 text-white transition-opacity ${sel ? "opacity-100" : "opacity-0"}`} strokeWidth={3} />
                              </span>
                              <span className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                                <GraduationCap className="w-4 h-4" />
                              </span>
                              <span className="flex-1 min-w-0">
                                <span className={`block text-sm font-medium truncate ${sel ? "text-indigo-700" : "text-slate-800"}`}>
                                  {c.name}
                                </span>
                                <span className="block text-xs text-slate-400">
                                  {c.studentCount} học viên{!c.isOwner ? " · Đồng quản lý" : ""}
                                </span>
                              </span>
                            </button>

                            {/* Nút toggle dropdown xem thành viên */}
                            {c.studentCount > 0 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedClasses((prev) => {
                                    const next = new Set(prev);
                                    next.has(c.id) ? next.delete(c.id) : next.add(c.id);
                                    return next;
                                  });
                                }}
                                className="w-8 h-8 rounded-lg hover:bg-slate-100 flex items-center justify-center text-slate-400 hover:text-slate-600 transition-colors"
                                title="Xem danh sách học viên"
                              >
                                <ChevronRight className={`w-4 h-4 transition-transform duration-200 ${isExpanded ? "rotate-90 text-indigo-500" : ""}`} />
                              </button>
                            )}
                          </div>

                          {/* Danh sách học viên xổ xuống */}
                          {isExpanded && (
                            <div className="pl-9 pr-2 py-1 space-y-1 border-l-2 border-indigo-50 ml-7 animate-fadeIn">
                              {classStudents.length === 0 ? (
                                <p className="text-[11px] text-slate-400 py-1">Đang tải hoặc chưa có thông tin học viên...</p>
                              ) : (
                                classStudents.map((s) => (
                                  <div
                                    key={s.id}
                                    className="flex items-center gap-2 py-1.5 px-2 rounded-md hover:bg-slate-50 transition-colors"
                                  >
                                    <span className="w-6 h-6 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center text-[10px] font-medium shrink-0 overflow-hidden">
                                      {s.avatarUrl ? (
                                        <img
                                          src={getAssetUrl(s.avatarUrl)}
                                          alt={s.name}
                                          className="w-full h-full object-cover"
                                          onError={(e) => {
                                            (e.currentTarget as HTMLImageElement).style.display = "none";
                                          }}
                                        />
                                      ) : null}
                                      <span>{initials(s.name)}</span>
                                    </span>
                                    <div className="flex-1 min-w-0">
                                      <span className="block text-xs font-medium text-slate-700 truncate">{s.name}</span>
                                      {s.phone && <span className="block text-[10px] text-slate-400 truncate">{s.phone}</span>}
                                    </div>
                                  </div>
                                ))
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )
              )}

              {/* ── Chế độ TẤT CẢ: giao cho toàn bộ học viên phù hợp ── */}
              {mode === "all" && (
                loadingStudents ? (
                  <div className="flex items-center justify-center py-12">
                    <Loader2 className="w-5 h-5 animate-spin text-slate-300" />
                  </div>
                ) : (
                  <div className="px-3 py-4">
                    <div className="rounded-xl bg-white ring-1 ring-indigo-100 p-4 flex items-start gap-3">
                      <div className="w-10 h-10 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                        <Globe className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-800">Giao cho tất cả học viên</p>
                        <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                          <span className="font-semibold text-indigo-600">{filtered.length}</span> học viên
                          {requiredAgeGroup ? ` thuộc nhóm ${AGE_GROUP_LABEL[requiredAgeGroup] ?? requiredAgeGroup}` : ""} sẽ nhận đề này.
                        </p>
                      </div>
                    </div>
                  </div>
                )
              )}

              {/* ── Chế độ CÁ NHÂN: chọn từng học viên ── */}
              {mode === "student" && (loadingStudents ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="w-5 h-5 animate-spin text-slate-300" />
                </div>
              ) : filtered.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <Users className="w-8 h-8 text-slate-200 mb-2" />
                  <p className="text-sm text-slate-400">Không tìm thấy học viên</p>
                </div>
              ) : (
                <div className="space-y-0.5">
                  {filtered.map((s) => {
                    const sel = selected.has(s.id);
                    return (
                      <button
                        key={s.id}
                        onClick={() => toggle(s.id)}
                        className={`group w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left transition-all duration-200 ease-out hover:translate-x-0.5 active:scale-[0.99] ${
                          sel
                            ? "bg-white ring-1 ring-indigo-200 shadow-sm"
                            : "hover:bg-white hover:shadow-sm"
                        }`}
                      >
                        <span
                          className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-all duration-200 ${
                            sel
                              ? "bg-indigo-600 border-indigo-600 scale-110"
                              : "border-slate-300 bg-white group-hover:border-indigo-400"
                          }`}
                        >
                          <Check
                            className={`w-3 h-3 text-white transition-all duration-200 ${
                              sel ? "scale-100 opacity-100" : "scale-50 opacity-0 group-hover:text-indigo-300 group-hover:opacity-40 group-hover:scale-100"
                            }`}
                            strokeWidth={3}
                          />
                        </span>
                        <span
                          onMouseEnter={(e) => showCard(s, e.currentTarget)}
                          onMouseLeave={hideCard}
                          className={`w-7 h-7 rounded-full overflow-hidden flex items-center justify-center text-[10px] font-semibold shrink-0 transition-all duration-200 group-hover:scale-105 ${
                          sel ? "bg-indigo-100 text-indigo-700 ring-2 ring-indigo-300" : "bg-slate-200 text-slate-600 group-hover:ring-2 group-hover:ring-slate-200"
                        }`}>
                          {s.avatarUrl ? (
                            <img
                              src={getAssetUrl(s.avatarUrl)}
                              alt={s.name}
                              className="w-full h-full object-cover"
                              onError={(e) => {
                                (e.currentTarget as HTMLImageElement).style.display = "none";
                                const sib = e.currentTarget.nextElementSibling as HTMLElement | null;
                                if (sib) sib.style.display = "flex";
                              }}
                            />
                          ) : null}
                          <span
                            className="w-full h-full items-center justify-center"
                            style={{ display: s.avatarUrl ? "none" : "flex" }}
                          >
                            {initials(s.name)}
                          </span>
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className={`block text-sm font-medium truncate transition-colors duration-200 ${sel ? "text-indigo-700" : "text-slate-800 group-hover:text-indigo-600"}`}>
                            {s.name}
                          </span>
                          {(s.phone || s.className) && (
                            <span className="block text-xs text-slate-400 truncate">
                              {[s.phone, s.className].filter(Boolean).join(" · ")}
                            </span>
                          )}
                        </span>
                        <ChevronRight
                          className={`w-4 h-4 shrink-0 text-slate-300 transition-all duration-200 ${
                            sel ? "opacity-0 -translate-x-1" : "opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 group-hover:text-indigo-400"
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>

          {/* Cột phải: cấu hình */}
          <div className="px-5 py-4 space-y-4">
            {/* Lịch — card nền xám nhạt. Đây là KHOẢNG thời gian học viên được làm đề:
                mở từ lúc nào (tuỳ chọn) → hạn chót phải hoàn thành. */}
            <div className="rounded-lg bg-slate-50 ring-1 ring-slate-100 p-3.5 space-y-3">
              <div className="space-y-1.5">
                <label className={`${labelCls} flex items-center gap-1.5`}>
                  <CalendarClock className="w-3.5 h-3.5 text-indigo-500" /> Mở làm bài
                  <span className="text-slate-400 font-normal">· tuỳ chọn</span>
                </label>
                {/* min: trình duyệt tự làm mờ ngày/giờ đã qua trong lịch. */}
                <input
                  type="datetime-local"
                  value={startTime}
                  min={minStart}
                  onChange={(e) => setStartTime(e.target.value)}
                  className={`${inputCls} ${startInPast ? "border-rose-300 bg-rose-50/40 focus:border-rose-400 focus:ring-rose-200" : ""}`}
                />
                <p className={`text-[11px] ${startInPast ? "text-rose-600 font-medium" : "text-slate-400"}`}>
                  {startInPast
                    ? "Thời điểm này đã qua — chọn lại từ hiện tại trở đi."
                    : "Để trống = học viên làm được ngay."}
                </p>
              </div>
              <div className="space-y-1.5">
                <label className={`${labelCls} flex items-center gap-1.5`}>
                  <CalendarCheck className="w-3.5 h-3.5 text-indigo-500" /> Hạn chót
                  <span className="text-rose-500 font-normal">*</span>
                </label>
                {/* min tính từ giờ mở + thời lượng đề + dự phòng, nên lịch không
                    cho chọn một hạn chót mà học viên không thể làm xong. */}
                <input
                  type="datetime-local"
                  value={deadline}
                  min={minDeadline}
                  onChange={(e) => setDeadline(e.target.value)}
                  className={`${inputCls} ${
                    deadlineTooEarly
                      ? "border-rose-300 bg-rose-50/40 focus:border-rose-400 focus:ring-rose-200"
                      : !deadline
                        ? "border-amber-300 bg-amber-50/40 focus:border-amber-400 focus:ring-amber-200"
                        : ""
                  }`}
                />
                <p
                  className={`text-[11px] ${
                    deadlineTooEarly
                      ? "text-rose-600 font-medium"
                      : !deadline
                        ? "text-amber-600 font-medium"
                        : "text-slate-400"
                  }`}
                >
                  {deadlineTooEarly
                    ? `Quá sớm — sớm nhất là ${minDeadline.replace("T", " ")}.`
                    : !deadline
                      ? "Bắt buộc: chọn hạn chót trước khi giao đề."
                      : "Sau thời điểm này, học viên không làm được đề nữa."}
                </p>
                {/* Nút điền nhanh: giáo viên không phải tự cộng nhẩm thời lượng đề. */}
                {examMinutes > 0 && (
                  <button
                    type="button"
                    onClick={() => setDeadline(minDeadline)}
                    className="text-[11px] font-medium text-indigo-600 hover:text-indigo-700 hover:underline"
                  >
                    Dùng mức tối thiểu ({examMinutes} phút làm bài + {DEADLINE_BUFFER_MINUTES} phút dự phòng)
                  </button>
                )}
              </div>
            </div>

            {/* Báo trước */}
            <div className="space-y-2">
              <label className={`${labelCls} flex items-center gap-1.5`}>
                <Bell className="w-3.5 h-3.5 text-indigo-500" /> Báo cho học viên trước
              </label>
              <div className="grid grid-cols-5 gap-1.5">
                {NOTIFY_PRESETS.map((p) => (
                  <button
                    key={p.value}
                    onClick={() => setNotifyBefore(p.value)}
                    className={`py-1.5 text-xs font-medium rounded-md border transition-all duration-150 hover:-translate-y-0.5 active:translate-y-0 ${
                      notifyBefore === p.value
                        ? "bg-indigo-600 text-white border-indigo-600 shadow-sm shadow-indigo-200"
                        : "bg-white text-slate-600 border-slate-200 hover:border-indigo-300 hover:text-indigo-600"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-slate-400">
                Theo mốc {startTime ? "mở làm bài" : "hạn chót"}. Gửi thông báo + push tự động.
              </p>
            </div>

            {/* Số lượt */}
            <div className="space-y-2">
              <label className={`${labelCls} flex items-center gap-1.5`}>
                <RotateCcw className="w-3.5 h-3.5 text-indigo-500" /> Số lượt làm tối đa
              </label>
              <div className="grid grid-cols-4 gap-1.5">
                {ATTEMPT_PRESETS.map((n) => (
                  <button
                    key={n}
                    onClick={() => setMaxAttempts(n)}
                    className={`py-1.5 text-xs font-medium rounded-md border transition-all duration-150 hover:-translate-y-0.5 active:translate-y-0 ${
                      maxAttempts === n
                        ? "bg-indigo-600 text-white border-indigo-600 shadow-sm shadow-indigo-200"
                        : "bg-white text-slate-600 border-slate-200 hover:border-indigo-300 hover:text-indigo-600"
                    }`}
                  >
                    {n} lần
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-3 cursor-pointer">
              <input type="checkbox" role="switch" checked={hideAnswers} onChange={e => setHideAnswers(e.target.checked)} className="mt-1 accent-indigo-600" />
              <span><span className="block text-sm font-semibold text-slate-800">Ẩn đáp án khi còn lượt làm</span>
              <span className="block text-xs text-slate-500">Hiện điểm và câu đúng/sai. Mở lời giải khi hết lượt hoặc hết hạn.</span></span>
            </label>
            {/* Lời nhắn */}
            <div className="space-y-1.5">
              <label className={`${labelCls} flex items-center gap-1.5`}>
                <MessageSquare className="w-3.5 h-3.5 text-indigo-500" /> Lời nhắn
                <span className="text-slate-400 font-normal">· tuỳ chọn</span>
              </label>
              <textarea
                rows={2}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                placeholder="VD: Làm nghiêm túc, không dùng tài liệu"
                className={`${inputCls} resize-none`}
              />
            </div>
          </div>
        </div>

        {/* Warning cam: còn thiếu gì trước khi giao được */}
        {missingRequirements.length > 0 && !submitting && (
          <div className="px-5 py-3 border-t border-amber-200 bg-amber-50">
            <div className="flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 ring-1 ring-amber-200">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold text-amber-900 leading-tight">
                  Chưa đủ thông tin để giao đề
                </p>
                <ul className="mt-1.5 space-y-1">
                  {missingRequirements.map((msg) => (
                    <li key={msg} className="flex items-start gap-1.5 text-[12px] text-amber-800 leading-snug">
                      <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                      <span>{msg}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 flex items-center justify-between bg-slate-50">
          <p className="text-xs text-slate-500">
            <span className="font-semibold text-indigo-600">{exams.length}</span> đề ·{" "}
            {mode === "class" ? (
              <>
                <span className="font-semibold text-indigo-600">{targetSummary.units}</span> lớp
                {targetSummary.students > 0 && <span className="text-slate-400"> (~{targetSummary.students} học viên)</span>}
              </>
            ) : (
              <><span className="font-semibold text-indigo-600">{targetSummary.students}</span> học viên</>
            )}
          </p>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-600 rounded-lg hover:bg-slate-200/70 transition-colors"
            >
              Huỷ
            </button>
            <button
              onClick={handleSubmit}
              disabled={submitting}
              title={missingRequirements[0] || "Giao bài"}
              className={`px-4 py-2 text-sm font-semibold rounded-lg flex items-center gap-2 transition-all duration-150 ${
                canSubmit
                  ? "bg-indigo-600 text-white hover:bg-indigo-700 hover:shadow-md hover:shadow-indigo-200 hover:-translate-y-0.5 active:translate-y-0"
                  : "bg-amber-100 text-amber-800 ring-1 ring-amber-300 hover:bg-amber-200 cursor-pointer"
              } ${submitting ? "opacity-70 cursor-wait" : ""}`}
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              Giao bài
            </button>
          </div>
        </div>
      </div>

      {/* Hover card — thông tin học viên, tối giản, nằm bên trái avatar */}
      {hovered && (
        <div
          className="fixed z-[60] w-64 animate-fadeIn"
          style={{ left: Math.max(8, hovered.x), top: Math.min(hovered.y, window.innerHeight - 210) }}
          onMouseEnter={() => {
            if (hoverTimer.current) clearTimeout(hoverTimer.current);
          }}
          onMouseLeave={hideCard}
        >
          <div className="bg-white rounded-2xl shadow-[0_8px_30px_rgba(15,23,42,0.12)] ring-1 ring-slate-100 p-4">
            {/* Header: avatar + tên */}
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-full overflow-hidden bg-slate-100 flex items-center justify-center text-slate-500 font-semibold shrink-0 ring-1 ring-slate-200">
                {hovered.student.avatarUrl ? (
                  <img src={getAssetUrl(hovered.student.avatarUrl)} alt={hovered.student.name} className="w-full h-full object-cover" />
                ) : (
                  initials(hovered.student.name)
                )}
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900 leading-snug truncate">{hovered.student.name}</h3>
                {hovered.student.ageGroup && (
                  <span className="inline-flex items-center mt-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-medium">
                    {AGE_GROUP_LABEL[hovered.student.ageGroup] ?? hovered.student.ageGroup}
                  </span>
                )}
              </div>
            </div>

            {/* Thông tin */}
            <div className="mt-3 pt-3 border-t border-slate-100 space-y-2 text-[13px]">
              {hovered.student.phone && (
                <p className="flex items-center gap-2.5 text-slate-600">
                  <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" /> {hovered.student.phone}
                </p>
              )}
              {hovered.student.email && (
                <p className="flex items-center gap-2.5 text-slate-600">
                  <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="truncate">{hovered.student.email}</span>
                </p>
              )}
              {hovered.student.address && (
                <p className="flex items-center gap-2.5 text-slate-600">
                  <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="truncate">{hovered.student.address}</span>
                </p>
              )}
              {fmtJoined(hovered.student.createdAt) && (
                <p className="flex items-center gap-2.5 text-slate-400">
                  <CalendarDays className="w-3.5 h-3.5 text-slate-400 shrink-0" /> Tham gia {fmtJoined(hovered.student.createdAt)}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
    {exams.length === 1 && (
      <ManageAssignmentsModal
        open={showManage}
        examId={exams[0].eId}
        examTitle={exams[0].eTitle}
        onClose={() => setShowManage(false)}
      />
    )}
    </>
  );
}
