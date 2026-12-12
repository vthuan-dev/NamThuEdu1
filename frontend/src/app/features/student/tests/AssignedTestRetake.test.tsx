import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { expect, it, vi } from "vitest";
import { TestList } from "./TestList";
import { ExamLobby } from "../test-taking/ExamLobby";

const api = vi.hoisted(() => ({
  getTests: vi.fn(),
  getTestDetail: vi.fn(),
  startTest: vi.fn(),
}));
vi.mock("@/services/studentApi", () => ({ studentApi: api }));
vi.mock("@/utils/authStorage", () => ({ getAuthUser: () => ({ age_group: "adults" }) }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const response = (data: unknown) => ({ data: { data } });
const completed = {
  assignment_id: 368,
  exam_id: 511,
  submission_id: 1308,
  exam_title: "IELTS-P1-LIS D1-LETTERS",
  exam_type: "THPT",
  exam_duration: 10,
  total_questions: 5,
  attempts_allowed: 5,
  attempts_used: 1,
  deadline: new Date(Date.now() + 86_400_000).toISOString(),
};

function mount(completedTests: object[], path = "/hoc-vien/bai-tap", inProgressTests: object[] = []) {
  api.getTests.mockResolvedValue(response({ completed: completedTests, in_progress: inProgressTests }));
  const router = createMemoryRouter([
    { path: "/hoc-vien/bai-tap", element: <TestList /> },
    { path: "/hoc-vien/phong-cho/:id", element: <ExamLobby /> },
    { path: "/hoc-vien/lam-bai-thpt/:id", element: <div>THPT player</div> },
    { path: "/hoc-vien/lam-bai-ielts/:id", element: <div>IELTS player</div> },
  ], { initialEntries: [path] });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  return router;
}

it("shows retake only for a completed assignment that is still open with attempts left, and opens the THPT player", async () => {
  api.startTest.mockClear();
  api.getTestDetail.mockResolvedValue(response({
    exam: { eId: 511, eType: "THPT", eTitle: completed.exam_title },
  }));
  const router = mount([
    completed,
    { ...completed, assignment_id: 369, exam_id: 512, submission_id: 1309, exam_title: "Exhausted", attempts_used: 5 },
    { ...completed, assignment_id: 370, exam_id: 513, submission_id: 1310, exam_title: "Expired", deadline: new Date(Date.now() - 86_400_000).toISOString() },
  ]);
  fireEvent.click(await screen.findByRole("button", { name: /Hoàn thành/ }));
  const retake = await screen.findByRole("link", { name: "Làm lại" });
  expect(retake).toHaveAttribute("href", "/hoc-vien/phong-cho/368");
  expect(screen.getAllByRole("link", { name: "Xem kết quả" })).toHaveLength(3);
  fireEvent.click(screen.getByRole("button", { name: "Dạng danh sách" }));
  const listRetake = screen.getByRole("link", { name: "Làm lại" });
  expect(listRetake).toHaveAttribute("href", "/hoc-vien/phong-cho/368");
  expect(screen.getAllByRole("link", { name: "Xem kết quả" })).toHaveLength(3);
  fireEvent.click(listRetake);
  await screen.findByText("THPT player");
  expect(router.state.location.pathname + router.state.location.search)
    .toBe("/hoc-vien/lam-bai-thpt/511?assignmentId=368");
  expect(api.startTest).not.toHaveBeenCalled();
});

it("keeps a real IELTS assignment on the IELTS player", async () => {
  api.startTest.mockClear();
  api.getTestDetail.mockResolvedValue(response({
    exam: { eId: 777, eType: "IELTS", eTitle: "Placement test" },
  }));
  const router = mount([], "/hoc-vien/phong-cho/369");
  await screen.findByText("IELTS player");
  expect(router.state.location.pathname + router.state.location.search)
    .toBe("/hoc-vien/lam-bai-ielts/777?assignmentId=369");
  expect(api.startTest).not.toHaveBeenCalled();
});

it("allows continuing the last IELTS attempt in both grid and list views", async () => {
  mount([], "/hoc-vien/bai-tap", [{ ...completed, exam_type: "IELTS", attempts_used: 5 }]);
  fireEvent.click(await screen.findByRole("button", { name: /Đang làm/ }));
  const continueLink = await screen.findByRole("link", { name: "Tiếp tục làm" });
  expect(continueLink).toHaveAttribute("href", "/hoc-vien/phong-cho/368");
  expect(screen.queryByText("Hết lượt thi")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Dạng danh sách" }));
  const listContinue = screen.getByRole("link", { name: "Tiếp tục" });
  expect(listContinue).toHaveAttribute("href", "/hoc-vien/phong-cho/368");
  expect(listContinue).not.toHaveClass("cursor-not-allowed");
});

it("keeps an active last attempt visible when the same exam is assigned again", async () => {
  mount([{ ...completed, assignment_id: 369, attempts_used: 1 }], "/hoc-vien/bai-tap", [
    { ...completed, exam_type: "IELTS", attempts_used: 5 },
  ]);
  fireEvent.click(await screen.findByRole("button", { name: /Đang làm/ }));
  expect(await screen.findByRole("link", { name: "Tiếp tục làm" }))
    .toHaveAttribute("href", "/hoc-vien/phong-cho/368");
});
