import { expect, it } from "vitest";
import { validateIeltsSkillData } from "./CreateIeltsExam";

const dataFor = (type: string, questionText = "Name: ___") => ({
  sections: [{
    sectionNumber: 1,
    audioUrl: "/files/audio/sample.mp3",
    transcript: "Listen to the conversations.",
    questions: Array.from({ length: 10 }, (_, index) => ({
      questionNumber: index + 1,
      questionType: type,
      questionText,
      correctAnswer: index === 0 ? "Miller" : "Maria",
    })),
  }],
});

it.each(["form-completion", "table-completion", "flow-chart-completion"])(
  "allows text-based %s without asking for an image",
  (type) => {
    expect(validateIeltsSkillData("listening", dataFor(type))).toEqual([]);
  },
);

it.each(["image-completion", "image_completion", "plan-map-diagram", "plan_map_diagram"])(
  "still requires an image for %s",
  (type) => {
    const issues = validateIeltsSkillData("listening", dataFor(type, ""));
    expect(issues.some(issue => issue.message.includes("chưa tải lên ảnh"))).toBe(true);
    const data = dataFor(type, "");
    Object.assign(data.sections[0].questions[0], { taskImage: "/files/image.png" });
    expect(validateIeltsSkillData("listening", data)).toEqual([]);
  },
);

it("reports missing text and answers for a blank form instead of asking for an image", () => {
  const data = dataFor("form-completion", "");
  data.sections[0].questions[0].correctAnswer = "";
  const issues = validateIeltsSkillData("listening", data);
  expect(issues.some(issue => issue.message.includes("thiếu nội dung"))).toBe(true);
  expect(issues.some(issue => issue.message.includes("chưa có đáp án đúng"))).toBe(true);
  expect(issues.some(issue => issue.message.includes("chưa tải lên ảnh"))).toBe(false);
});
