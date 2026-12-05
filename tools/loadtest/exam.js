import { check, fail, sleep } from "k6";
import { SharedArray } from "k6/data";
import { scenario } from "k6/execution";
import http from "k6/http";
import { Counter } from "k6/metrics";

const fixture = JSON.parse(open(__ENV.LOADTEST_MANIFEST));
const { baseUrl, sessionId, token } = fixture;
const students = new SharedArray("demo students", () => fixture.students);
const duration = Number(__ENV.LOADTEST_SECONDS || 900);
const answerCount = new Counter("latest_client_answers");
const submitted = new Counter("submitted_students");
const disconnects = new Counter("simulated_disconnects");
const checkRequest = (res, name, status = 200) => {
  if (!check(res, { [name]: (r) => r.status === status }))
    fail(`${name}: HTTP ${res.status}, ${res.error || res.body}`);
  return res;
};

export const options = {
  noConnectionReuse: true,
  scenarios: {
    exam: {
      executor: "per-vu-iterations",
      vus: students.length,
      iterations: 1,
      maxDuration: `${duration + 100}s`,
    },
  },
  thresholds: {
    checks: ["rate==1"],
    "http_req_duration{name:answers}": ["p(95)<300"],
    "http_req_duration{name:heartbeat}": ["p(95)<150"],
    submitted_students: [`count==${students.length}`],
  },
  summaryTrendStats: ["avg", "med", "p(95)", "max"],
};

function request(method, path, name, payload) {
  return http.request(
    method,
    `${baseUrl}/api${path}`,
    payload === undefined ? null : JSON.stringify(payload),
    {
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Origin: baseUrl,
      },
      tags: { name },
    },
  );
}

function answer(item, seq) {
  switch (item.type) {
    case "mcq":
      return item.options[seq % item.options.length].id;
    case "mcq_multi":
      return [item.options[seq % item.options.length].id];
    case "true_false":
      return Object.fromEntries(item.options.map((p) => [p.id, seq % 2 === 0]));
    case "matching":
      return Object.fromEntries(
        item.options.left.map((p, i) => [
          p.id,
          item.options.right[i % item.options.right.length].id,
        ]),
      );
    case "short_answer":
    case "essay":
      return `Jawaban ${seq}`;
    default:
      throw new Error(`Unknown type ${item.type}`);
  }
}

export default function () {
  const id = scenario.iterationInTest;
  const { username, password, sessionId: studentSession, token: studentToken } = students[id];
  const deviceId = `k6-${id}`;
  sleep(Math.random() * Math.min(15, duration / 4));
  checkRequest(request("POST", "/auth/login", "login", { username, password, deviceId }), "login");
  const { attemptId } = checkRequest(
    request("POST", `/student/sessions/${studentSession ?? sessionId}/start`, "start", {
      token: studentToken ?? token,
      deviceId,
    }),
    "start",
  ).json();
  const path = `/attempts/${attemptId}`;
  const pack = checkRequest(request("GET", `${path}/package`, "package"), "package").json();
  if (pack.media.length) {
    for (const res of http.batch(
      pack.media.map((media) => [
        "GET",
        `${baseUrl}${media.url}`,
        null,
        { responseType: "none", tags: { name: "media" } },
      ]),
    ))
      checkRequest(res, "media");
  }

  const latest = {};
  const pending = {};
  const started = Date.now();
  const deadline = started + duration * 1000;
  const outages =
    id % 4 === 0
      ? [
          [0.2, 0.27],
          [0.57, 0.65],
        ]
      : [];
  const startedOutages = new Set();
  let seq = 0;
  let answerAt = started;
  let heartbeatAt = started;
  const flush = () => {
    const items = Object.values(pending);
    if (!items.length) return;
    const res = checkRequest(
      request("POST", `${path}/answers`, "answers", { deviceId, items }),
      "answers",
    ).json();
    for (const item of items) {
      if (res.ackSeq[item.questionId] !== item.seq) fail("An answer was not acknowledged");
      delete pending[item.questionId];
    }
  };
  while (Date.now() < deadline) {
    const now = Date.now();
    const elapsed = (now - started) / (deadline - started);
    const outage = outages.findIndex(([from, to]) => from <= elapsed && elapsed < to);
    if (outage >= 0 && !startedOutages.has(outage)) {
      disconnects.add(1);
      startedOutages.add(outage);
    }
    if (now >= answerAt) {
      const item = pack.items[seq % pack.items.length];
      seq++;
      const entry = { questionId: item.questionId, value: answer(item, seq), seq, clientTs: now };
      pending[item.questionId] = entry;
      latest[item.questionId] = entry;
      answerAt = now + (5 + 15 * Math.random()) * 1000;
    }
    if (outage === -1) {
      flush();
      if (now >= heartbeatAt) {
        checkRequest(request("POST", `${path}/heartbeat`, "heartbeat"), "heartbeat");
        heartbeatAt = now + 15_000;
      }
    }
    sleep(0.25);
  }
  const finalSeqs = Object.fromEntries(
    Object.values(latest).map(({ questionId, seq }) => [questionId, seq]),
  );
  answerCount.add(Object.keys(finalSeqs).length);
  console.log(JSON.stringify({ attemptId, latest: Object.values(latest) }));
  flush();
  checkRequest(request("POST", `${path}/submit`, "submit", { finalSeqs }), "submit");
  submitted.add(1);
}
