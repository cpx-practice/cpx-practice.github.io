// 관리자 화면: 계정 하나의 CPX 기록(records + recordDetails)을 모두 지운다.
// firestore.rules 에서 관리자에게 records 는 목록 조회(list)·삭제만, recordDetails 는 삭제만 열었다.
// 그래서 다른 계정의 대화 전사·채점 원문은 관리자도 읽지 못하고, 백업 파일에는 목록 값(날짜·주제·점수·메모)만 담긴다.
// 관리자 자기 계정은 원래 본인 것이라 전사·채점 원문까지 백업에 넣는다.
// Firestore 함수는 밖에서 받아(fs) 노드 테스트에서 가짜로 바꿔 끼운다(test/adminRecords.test.mjs).

/** 한 번에 묶어 지우는 기록 수. 기록 하나에 문서 둘(records·recordDetails)이라 일괄 쓰기 한도 500 안에 든다. */
export const PURGE_CHUNK = 200;

/** Firestore 값 → JSON 으로 옮길 수 있는 값. 시각(Timestamp)은 ISO 문자열로 바꾼다. */
export function toPlain(v) {
  if (v && typeof v.toDate === "function") return v.toDate().toISOString();
  if (Array.isArray(v)) return v.map(toPlain);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toPlain(x)]));
  return v;
}

/** 이 계정의 기록 목록을 가져온다. [{ id, data }] */
export async function listUserRecords(fs, db, uid) {
  const snap = await fs.getDocs(fs.query(fs.collection(db, "records"), fs.where("uid", "==", uid)));
  const rows = [];
  snap.forEach((d) => rows.push({ id: d.id, data: d.data() }));
  return rows;
}

/**
 * 백업 내용(JSON 으로 저장할 객체). withDetails 가 참이면(관리자 자기 계정) 전사·채점 원문도 읽어 넣는다.
 * 원문을 못 읽은 기록은 detail 없이 넣는다(옛 기록은 원문 문서가 아예 없다).
 */
export async function buildBackup(fs, db, account, rows, { withDetails = false, now = new Date() } = {}) {
  const records = [];
  for (const r of rows) {
    const item = { id: r.id, ...toPlain(r.data) };
    if (withDetails) {
      try {
        const d = await fs.getDoc(fs.doc(db, "recordDetails", r.id));
        if (d.exists()) item.detail = toPlain(d.data());
      } catch {
        /* 원문 없이 목록 값만 남긴다 */
      }
    }
    records.push(item);
  }
  return {
    kind: "cpxpert-records-backup",
    exportedAt: now.toISOString(),
    account: { uid: account.uid, nickname: account.nickname || "", email: account.email || "" },
    includesTranscripts: withDetails,
    count: records.length,
    records,
  };
}

/** 백업 파일 이름: cpxpert-기록백업-{닉네임 또는 uid 앞 8자}-{YYYYMMDD-HHMM}.json */
export function backupFileName(account, now = new Date()) {
  const p2 = (n) => String(n).padStart(2, "0");
  const who = String(account.nickname || account.uid.slice(0, 8)).replace(/[^\p{L}\p{N}_-]+/gu, "_").slice(0, 30) || "account";
  const at = `${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}-${p2(now.getHours())}${p2(now.getMinutes())}`;
  return `cpxpert-기록백업-${who}-${at}.json`;
}

/**
 * 기록을 지운다. 기록마다 원문(recordDetails)을 먼저, 목록(records)을 나중에 — 같은 일괄 쓰기 안이라 함께 성공하거나 함께 실패한다.
 * PURGE_CHUNK 개씩 나눠 커밋하고, 지운 기록 수를 돌려준다. 중간 묶음이 실패하면 그때까지 지운 수를 err.deleted 에 담아 던진다.
 */
export async function purgeRecords(fs, db, ids, onProgress = () => {}) {
  let deleted = 0;
  for (let i = 0; i < ids.length; i += PURGE_CHUNK) {
    const part = ids.slice(i, i + PURGE_CHUNK);
    const batch = fs.writeBatch(db);
    for (const id of part) {
      batch.delete(fs.doc(db, "recordDetails", id));
      batch.delete(fs.doc(db, "records", id));
    }
    try {
      await batch.commit();
    } catch (e) {
      e.deleted = deleted;
      throw e;
    }
    deleted += part.length;
    onProgress(deleted, ids.length);
  }
  return deleted;
}
