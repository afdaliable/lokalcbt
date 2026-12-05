import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

const now = () => Date.now();
const id = () => text("id").primaryKey();
const ts = {
  createdAt: integer("created_at").notNull().$defaultFn(now),
  updatedAt: integer("updated_at").notNull().$defaultFn(now).$onUpdateFn(now),
};
const bool = (name: string) => integer(name, { mode: "boolean" });

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  valueJson: text("value_json").notNull(),
  ...ts,
});

export const classes = sqliteTable(
  "classes",
  {
    id: id(),
    name: text("name").notNull(),
    gradeLevel: integer("grade_level"),
    major: text("major"),
    homeroomTeacherId: text("homeroom_teacher_id"),
    deletedAt: integer("deleted_at"),
    ...ts,
  },
  (t) => [uniqueIndex("classes_name_uq").on(t.name).where(sql`${t.deletedAt} is null`)],
);

export const users = sqliteTable(
  "users",
  {
    id: id(),
    role: text("role", { enum: ["admin", "teacher", "proctor", "student"] }).notNull(),
    username: text("username").notNull(),
    fullName: text("full_name").notNull(),
    passwordHash: text("password_hash").notNull(),
    nisn: text("nisn"),
    nis: text("nis"),
    nip: text("nip"),
    gender: text("gender", { enum: ["L", "P"] }),
    classId: text("class_id").references(() => classes.id),
    active: bool("active").notNull().default(true),
    mustChangePassword: bool("must_change_password").notNull().default(false),
    // Only for printing participant cards; cleared once the student changes password.
    plainInitialPassword: text("plain_initial_password"),
    deletedAt: integer("deleted_at"),
    ...ts,
  },
  (t) => [
    uniqueIndex("users_username_uq").on(t.username).where(sql`${t.deletedAt} is null`),
    index("users_class_idx").on(t.classId),
    index("users_role_idx").on(t.role),
  ],
);

export const rooms = sqliteTable("rooms", {
  id: id(),
  name: text("name").notNull(),
  capacity: integer("capacity").notNull().default(0),
  deletedAt: integer("deleted_at"),
  ...ts,
});

export const subjects = sqliteTable("subjects", {
  id: id(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  deletedAt: integer("deleted_at"),
  ...ts,
});

export const questionBanks = sqliteTable("question_banks", {
  id: id(),
  subjectId: text("subject_id").references(() => subjects.id),
  ownerId: text("owner_id").references(() => users.id),
  name: text("name").notNull(),
  gradeLevel: integer("grade_level"),
  description: text("description"),
  packageHash: text("package_hash"),
  packageSubject: text("package_subject", { mode: "json" }).$type<{ code: string; name: string }>(),
  deletedAt: integer("deleted_at"),
  ...ts,
});

export const stimuli = sqliteTable("stimuli", {
  id: id(),
  bankId: text("bank_id")
    .notNull()
    .references(() => questionBanks.id),
  title: text("title").notNull(),
  contentMd: text("content_md").notNull(),
  deletedAt: integer("deleted_at"),
  ...ts,
});

export const questions = sqliteTable(
  "questions",
  {
    id: id(),
    bankId: text("bank_id")
      .notNull()
      .references(() => questionBanks.id),
    type: text("type", {
      enum: ["mcq", "mcq_multi", "true_false", "matching", "short_answer", "essay"],
    }).notNull(),
    stemMd: text("stem_md").notNull(),
    explanationMd: text("explanation_md"),
    stimulusId: text("stimulus_id").references(() => stimuli.id),
    optionsJson: text("options_json"),
    answerKeyJson: text("answer_key_json").notNull(),
    scoringJson: text("scoring_json"),
    defaultPoints: real("default_points").notNull().default(1),
    difficultyLabel: text("difficulty_label"),
    tagsJson: text("tags_json").notNull().default("[]"),
    version: integer("version").notNull().default(1),
    sortOrder: integer("sort_order").notNull().default(0),
    archivedAt: integer("archived_at"),
    deletedAt: integer("deleted_at"),
    ...ts,
  },
  (t) => [index("questions_bank_idx").on(t.bankId)],
);

export const media = sqliteTable("media", {
  id: id(),
  sha256: text("sha256").notNull().unique(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  originalName: text("original_name"),
  ...ts,
});

export const exams = sqliteTable("exams", {
  id: id(),
  name: text("name").notNull(),
  subjectId: text("subject_id").references(() => subjects.id),
  authorId: text("author_id").references(() => users.id),
  durationMinutes: integer("duration_minutes").notNull(),
  shuffleQuestions: bool("shuffle_questions").notNull().default(false),
  shuffleOptions: bool("shuffle_options").notNull().default(false),
  showScoreAfter: bool("show_score_after").notNull().default(false),
  allowReview: bool("allow_review").notNull().default(true),
  minMinutesBeforeSubmit: integer("min_minutes_before_submit").notNull().default(0),
  passingScore: real("passing_score").notNull().default(75),
  selectionJson: text("selection_json").notNull().default('{"mode":"fixed"}'),
  instructionsMd: text("instructions_md"),
  status: text("status", { enum: ["draft", "ready", "archived"] })
    .notNull()
    .default("draft"),
  ...ts,
});

export const examItems = sqliteTable(
  "exam_items",
  {
    examId: text("exam_id")
      .notNull()
      .references(() => exams.id),
    questionId: text("question_id")
      .notNull()
      .references(() => questions.id),
    position: integer("position").notNull(),
    points: real("points").notNull(),
  },
  (t) => [primaryKey({ columns: [t.examId, t.questionId] })],
);

export const examSessions = sqliteTable("exam_sessions", {
  id: id(),
  examId: text("exam_id")
    .notNull()
    .references(() => exams.id),
  roomId: text("room_id").references(() => rooms.id),
  name: text("name").notNull(),
  startsAt: integer("starts_at").notNull(),
  endsAt: integer("ends_at").notNull(),
  token: text("token").notNull(),
  tokenRotatedAt: integer("token_rotated_at").notNull(),
  previousToken: text("previous_token"),
  tokenRotationMinutes: integer("token_rotation_minutes").notNull().default(15),
  requireToken: bool("require_token").notNull().default(true),
  status: text("status", { enum: ["scheduled", "open", "closed"] })
    .notNull()
    .default("scheduled"),
  ...ts,
});

export const sessionParticipants = sqliteTable(
  "session_participants",
  {
    id: id(),
    sessionId: text("session_id")
      .notNull()
      .references(() => examSessions.id),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    status: text("status", { enum: ["not_started", "in_progress", "submitted", "blocked"] })
      .notNull()
      .default("not_started"),
    extraMinutes: integer("extra_minutes").notNull().default(0),
    loginCount: integer("login_count").notNull().default(0),
    lastSeenAt: integer("last_seen_at"),
    lastIp: text("last_ip"),
    deviceLabel: text("device_label"),
    ...ts,
  },
  (t) => [
    uniqueIndex("sp_session_user_uq").on(t.sessionId, t.userId),
    index("sp_session_status_idx").on(t.sessionId, t.status),
  ],
);

export const attempts = sqliteTable("attempts", {
  id: id(),
  participantId: text("participant_id")
    .notNull()
    .unique()
    .references(() => sessionParticipants.id),
  seed: text("seed").notNull(),
  itemOrderJson: text("item_order_json").notNull(),
  optionOrderJson: text("option_order_json").notNull(),
  startedAt: integer("started_at").notNull(),
  deadlineAt: integer("deadline_at").notNull(),
  submittedAt: integer("submitted_at"),
  submitReason: text("submit_reason", { enum: ["student", "timeout", "proctor", "server_close"] }),
  scoreRaw: real("score_raw"),
  scoreMax: real("score_max"),
  scoreFinal: real("score_final"),
  gradingStatus: text("grading_status", { enum: ["pending", "auto_done", "needs_manual", "final"] })
    .notNull()
    .default("pending"),
  ...ts,
});

export const sessionMessages = sqliteTable(
  "session_messages",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    sessionId: text("session_id")
      .notNull()
      .references(() => examSessions.id, { onDelete: "cascade" }),
    participantId: text("participant_id").references(() => sessionParticipants.id, {
      onDelete: "cascade",
    }),
    text: text("text").notNull(),
  },
  (t) => [index("session_messages_session_idx").on(t.sessionId)],
);

export const sessionMinutes = sqliteTable("session_minutes", {
  id: id(),
  sessionId: text("session_id")
    .notNull()
    .unique()
    .references(() => examSessions.id, { onDelete: "cascade" }),
  supervisorName: text("supervisor_name").notNull(),
  notes: text("notes").notNull(),
  ...ts,
  updatedBy: text("updated_by")
    .notNull()
    .references(() => users.id),
});

export const answers = sqliteTable(
  "answers",
  {
    attemptId: text("attempt_id")
      .notNull()
      .references(() => attempts.id),
    questionId: text("question_id")
      .notNull()
      .references(() => questions.id),
    valueJson: text("value_json").notNull(),
    flagged: bool("flagged").notNull().default(false),
    clientSeq: integer("client_seq").notNull(),
    clientTs: integer("client_ts"),
    serverTs: integer("server_ts").notNull(),
    autoPoints: real("auto_points"),
    manualPoints: real("manual_points"),
    graderId: text("grader_id"),
    graderNote: text("grader_note"),
  },
  (t) => [
    primaryKey({ columns: [t.attemptId, t.questionId] }),
    index("answers_attempt_idx").on(t.attemptId),
  ],
);

export const attemptEvents = sqliteTable(
  "attempt_events",
  {
    id: id(),
    attemptId: text("attempt_id")
      .notNull()
      .references(() => attempts.id),
    type: text("type").notNull(),
    payloadJson: text("payload_json"),
    clientTs: integer("client_ts"),
    serverTs: integer("server_ts").notNull(),
  },
  (t) => [index("attempt_events_attempt_idx").on(t.attemptId)],
);

export const auditLog = sqliteTable("audit_log", {
  id: id(),
  actorId: text("actor_id"),
  action: text("action").notNull(),
  entity: text("entity").notNull(),
  entityId: text("entity_id"),
  payloadJson: text("payload_json"),
  at: integer("at").notNull(),
});

export const loginSessions = sqliteTable("login_sessions", {
  id: id(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  tokenHash: text("token_hash").notNull().unique(),
  deviceId: text("device_id"),
  ip: text("ip"),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
  revokedAt: integer("revoked_at"),
});
