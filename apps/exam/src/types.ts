import type { QuestionType } from "@lokalcbt/shared";

export type StudentUser = {
  id: string;
  role: string;
  username: string;
  fullName: string;
  classId?: string | null;
  mustChangePassword: boolean;
  requiresPasswordChange?: boolean;
};

export type StudentSessionItem = {
  id: string;
  name: string;
  examId: string;
  examName: string;
  subjectName: string | null;
  roomName: string | null;
  durationMinutes: number;
  itemCount: number;
  requireToken: boolean;
  instructionsMd: string | null;
  participantStatus: "not_started" | "in_progress" | "submitted" | "blocked";
  attemptId: string | null;
  submittedAt: number | null;
  startsAt: number;
  endsAt: number;
};

export type TextOption = { id: string; text_md: string; media_id?: string };
export type StatementOption = { id: string; statement_md: string };
export type MatchingOptions = { left: TextOption[]; right: TextOption[] };

export type PackageQuestion = {
  questionId: string;
  number: number;
  type: QuestionType;
  stemMd: string;
  stimulusId: string | null;
  options: TextOption[] | StatementOption[] | MatchingOptions | null;
  points: number;
};

export type PackageStimulus = {
  id: string;
  title: string;
  contentMd: string;
};

export type PackageMedia = {
  id: string;
  url: string;
  size: number;
};

export type ExamPackage = {
  attemptId: string;
  serverNow: number;
  startedAt: number;
  deadlineAt: number;
  student: { fullName: string; username: string; className: string | null };
  exam: {
    name: string;
    instructionsMd: string;
    allowReview: boolean;
    minMinutesBeforeSubmit: number;
    showScoreAfter: boolean;
  };
  items: PackageQuestion[];
  stimuli: PackageStimulus[];
  media: PackageMedia[];
  answers: { questionId: string; value: unknown; flagged: boolean; seq: number }[];
  packageHash: string;
};

export type ConnectionStatus = "synced" | "pending" | "offline";
export type AttemptRuntimeStatus = "in_progress" | "blocked" | "force_submitted" | "submitted";
