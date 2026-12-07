import React, { useState, useEffect, useMemo } from 'react';
import { initializeApp } from 'firebase/app';
import {
  initializeFirestore, collection, doc, onSnapshot, addDoc, updateDoc, deleteDoc, setDoc,
  arrayUnion, deleteField
} from 'firebase/firestore';
import {
  Plus, Users, BarChart3, Table2, FileText, Trash2, ArrowLeft, Printer,
  ListOrdered, Sparkles, Send, QrCode, Lock, Unlock, ShieldCheck, Download, Heart,
  MessageSquare, Award, X, UserPlus, UserMinus, LogOut, AlertCircle, RefreshCw,
  ArrowRightLeft, Eye, CheckCircle2, RotateCcw
} from 'lucide-react';

const firebaseConfig = {
  apiKey: "AIzaSyCFph01cvdwbpf8Cwj2-eXf-lPHOB_857M",
  authDomain: "munsu-statistics.firebaseapp.com",
  projectId: "munsu-statistics",
  storageBucket: "munsu-statistics.firebasestorage.app",
  messagingSenderId: "727648531808",
  appId: "1:727648531808:web:8696140334355acefa5a05",
  measurementId: "G-Y2H0M1S7SG"
};

const app = initializeApp(firebaseConfig);
const db = initializeFirestore(app, {
  experimentalForceLongPolling: true
});

const TEACHER_PIN = '문수중12!';
const MAX_CLASS_STUDENTS = 29;
const MAX_GROUPS_PER_CLASS = 7;
const MAX_GROUP_MEMBERS = 5;
const MAX_SURVEY_RESPONSES = 25;
const MAX_USER_PARTICIPATIONS = 7;
const UNIT_PRESETS = ['분', '시간', '회', '개', '권', 'cm', 'kg', 'km', '원', '점'];

const GUIDE_TEMPLATES = [
  { label: '최빈 계급 분석', text: '• 가장 도수가 큰 계급은 (   ) 이상 (   ) 미만으로, 전체의 (   )%를 차지한다.\n' },
  { label: '대표값 비교', text: '• 평균은 (   ), 중앙값은 (   )이며, 두 값의 차이를 볼 때 (평균/중앙값)이 자료를 더 잘 대표한다.\n' },
  { label: '전체 분포 특징', text: '• 전체적으로 자료가 (왼쪽/가운데/오른쪽) 계급에 몰려 있으며, 이를 통해 우리 반 학생들은 ~하다는 사실을 알 수 있다.\n' },
  { label: '구간 누적 비율 분석', text: '• (   ) 이상인 학생은 전체의 (   )%이며, 반대로 (   ) 미만인 학생은 (   )%를 차지한다.\n' },
  { label: '조사 결론 및 제언', text: '• 이번 통계 조사를 종합해 볼 때, 우리 반의 ~한 문제를 개선(또는 유지)하기 위해 ~할 필요가 있다.\n' }
];

// 학번 공백·숫자 타입 불일치로 인한 미지정 판정 방지용 정규화 함수
function normId(id) {
  return String(id ?? '').trim();
}

function parseStudentId(rawId) {
  const clean = normId(rawId);
  if (!/^\d{4}$/.test(clean)) return null;
  const stuNum = Number(clean.slice(2, 4));
  if (stuNum < 1 || stuNum > 35) return null;
  return { studentId: clean, className: `${clean[1]}반` };
}

function getCreatedTimeMs(createdAt) {
  if (!createdAt) return 0;
  if (typeof createdAt === 'number') return createdAt;
  if (typeof createdAt.toMillis === 'function') return createdAt.toMillis();
  if (createdAt.seconds) return createdAt.seconds * 1000;
  return 0;
}

function getStudentMission(survey, studentId) {
  const sid = normId(studentId);
  if (!survey || !sid) return { stem: false, table: false, hist: false, poly: false };
  if (survey.memberMissions && survey.memberMissions[sid]) {
    return survey.memberMissions[sid];
  }
  return survey.missionStatus || { stem: false, table: false, hist: false, poly: false };
}

function getStudentInterpretation(survey, studentId) {
  const sid = normId(studentId);
  if (!survey || !sid) return '';
  if (survey.memberInterpretations && survey.memberInterpretations[sid] !== undefined) {
    return survey.memberInterpretations[sid];
  }
  return survey.interpretation || '';
}

function getStudentRubric(survey, studentId) {
  const sid = normId(studentId);
  if (!survey || !sid) return 20;
  if (survey.memberRubrics && survey.memberRubrics[sid] !== undefined) {
    return Number(survey.memberRubrics[sid]);
  }
  return Number(survey.rubricAnalysis ?? 20);
}

function getStudentSubmission(survey, studentId, submissionsMap = {}, className = '') {
  const sid = normId(studentId);
  if (!sid) return null;
  const cls = className || survey?.className || '';
  if (cls && submissionsMap[`${cls}_${sid}`]) {
    return submissionsMap[`${cls}_${sid}`];
  }
  if (submissionsMap[sid]) {
    return submissionsMap[sid];
  }
  if (!survey) return null;
  if (survey.memberSubmissions && survey.memberSubmissions[sid]) {
    return survey.memberSubmissions[sid];
  }
  return (survey.individualSubmissions || []).find((item) => normId(item.studentId) === sid) || null;
}

function computeStats(values) {
  if (!values || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const mean = Number((sum / n).toFixed(1));
  const median = n % 2 === 1 ? sorted[Math.floor(n / 2)] : Number(((sorted[n / 2 - 1] + sorted[n / 2]) / 2).toFixed(1));
  const freqMap = {};
  sorted.forEach((v) => { freqMap[v] = (freqMap[v] || 0) + 1; });
  const maxFreq = Math.max(...Object.values(freqMap));
  const modes = Object.keys(freqMap).filter((k) => freqMap[k] === maxFreq).map(Number);
  return {
    n, min: sorted[0], max: sorted[n - 1], range: Number((sorted[n - 1] - sorted[0]).toFixed(1)),
    mean, median, modeText: maxFreq === 1 && n > 1 ? '없음(모두 1회)' : `${modes.join(', ')} (${maxFreq}회)`
  };
}

function buildFreqTable(survey) {
  const values = (survey?.entries || []).map((e) => Number(e.value));
  if (values.length === 0) return [];
  const start = Number(survey.classStart) || 0;
  const width = Math.max(1, Number(survey.classWidth) || 10);
  const maxVal = Math.max(...values);
  const rows = [];
  let cur = start;
  while (cur <= maxVal || rows.length === 0) {
    const end = cur + width;
    const count = values.filter((v) => v >= cur && v < end).length;
    rows.push({ min: cur, max: end, mid: (cur + end) / 2, count, relFreq: Number((count / values.length).toFixed(2)) });
    cur = end;
    if (rows.length > 20) break;
  }
  return rows;
}

export default function App() {
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem('munsu_stats_user'));
      if (!saved) return null;
      return {
        ...saved,
        studentId: normId(saved.studentId),
        studentName: String(saved.studentName || '').trim()
      };
    } catch { return null; }
  });
  const [loginId, setLoginId] = useState('');
  const [loginName, setLoginName] = useState('');
  const [loginError, setLoginError] = useState('');

  const [surveys, setSurveys] = useState([]);
  const [submissionsMap, setSubmissionsMap] = useState({});
  const [classSettings, setClassSettings] = useState({});
  const [loading, setLoading] = useState(true);

  const [selectedId, setSelectedId] = useState(() => {
    try { return sessionStorage.getItem('munsu_stats_selected_id') || null; } catch { return null; }
  });
  const [isCreating, setIsCreating] = useState(false);
  const [creatingSubmit, setCreatingSubmit] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [isTeacherMode, setIsTeacherMode] = useState(false);
  const [teacherClass, setTeacherClass] = useState('1반');

  const [groupName, setGroupName] = useState('');
  const [topic, setTopic] = useState('');
  const [unit, setUnit] = useState('');
  const [roomPin, setRoomPin] = useState('');

  const updateSelectedId = (id) => {
    setSelectedId(id);
    try {
      if (id) sessionStorage.setItem('munsu_stats_selected_id', id);
      else sessionStorage.removeItem('munsu_stats_selected_id');
    } catch {}
  };

  useEffect(() => {
    const unsub1 = onSnapshot(collection(db, 'surveys'), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      list.sort((a, b) => getCreatedTimeMs(a.createdAt) - getCreatedTimeMs(b.createdAt));
      setSurveys(list);
      setLoading(false);
    }, (err) => {
      console.error('Firestore surveys 구독 오류:', err);
      setLoading(false);
    });

    const unsub2 = onSnapshot(collection(db, 'classSettings'), (snap) => {
      const map = {};
      snap.docs.forEach((d) => { map[d.id] = d.data(); });
      setClassSettings(map);
    });

    const unsub3 = onSnapshot(collection(db, 'submissions'), (snap) => {
      const map = {};
      snap.docs.forEach((d) => {
        const data = d.data();
        const sid = normId(data.studentId);
        map[d.id] = { id: d.id, ...data, studentId: sid };
        if (data.className && sid) {
          map[`${data.className}_${sid}`] = { id: d.id, ...data, studentId: sid };
        }
      });
      setSubmissionsMap(map);
    });

    return () => { unsub1(); unsub2(); unsub3(); };
  }, []);

  useEffect(() => {
    if (!loading && selectedId && surveys.length > 0 && !surveys.some((s) => s.id === selectedId)) {
      updateSelectedId(null);
    }
  }, [loading, selectedId, surveys]);

  useEffect(() => {
    if (!currentUser) return;
    const resets = (classSettings[currentUser.className]?.resetStudents || []).map(normId);
    if (resets.includes(normId(currentUser.studentId))) {
      alert('선생님에 의해 계정이 초기화되었습니다. 올바른 학번과 이름으로 다시 로그인해 주세요.');
      setCurrentUser(null);
      updateSelectedId(null);
      setIsCreating(false);
      sessionStorage.removeItem('munsu_stats_user');
    }
  }, [classSettings, currentUser]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginError('');
    const parsed = parseStudentId(loginId);
    const cleanName = loginName.trim();
    if (!parsed) return setLoginError('학번은 4자리 숫자로 입력해 주세요. (예: 1212)');
    if (!/^[가-힣]{2,5}$/.test(cleanName)) return setLoginError('이름은 한글 2~5자로 입력해 주세요.');

    const clsSurveys = surveys.filter((s) => s.className === parsed.className);
    const known = new Map();
    clsSurveys.forEach((s) => {
      (s.memberList || []).forEach((m) => known.set(normId(m.studentId), String(m.studentName || '').trim()));
      (s.entries || []).forEach((ent) => known.set(normId(ent.studentId), String(ent.studentName || '').trim()));
    });
    Object.values(submissionsMap).forEach((sub) => {
      if (sub.className === parsed.className && sub.studentId && sub.studentName) {
        known.set(normId(sub.studentId), String(sub.studentName || '').trim());
      }
    });

    if (known.has(parsed.studentId) && known.get(parsed.studentId) !== cleanName) {
      return setLoginError(`학번 [${parsed.studentId}]은 이미 [${known.get(parsed.studentId)}] 학생으로 등록되어 있습니다.`);
    }
    if (!known.has(parsed.studentId) && known.size >= MAX_CLASS_STUDENTS) {
      return setLoginError(`${parsed.className} 최대 정원(${MAX_CLASS_STUDENTS}명)이 초과되었습니다.`);
    }

    const resets = classSettings[parsed.className]?.resetStudents || [];
    if (resets.map(normId).includes(parsed.studentId)) {
      await setDoc(doc(db, 'classSettings', parsed.className), {
        resetStudents: resets.filter((id) => normId(id) !== parsed.studentId)
      }, { merge: true });
    }

    const userObj = { studentId: parsed.studentId, studentName: cleanName, className: parsed.className };
    setCurrentUser(userObj);
    sessionStorage.setItem('munsu_stats_user', JSON.stringify(userObj));
  };

  const handleLogout = () => {
    setCurrentUser(null);
    updateSelectedId(null);
    setIsCreating(false);
    setIsTeacherMode(false);
    sessionStorage.removeItem('munsu_stats_user');
  };

  // 전체 모둠에서 정규화된 학번으로 소속 모둠을 정확히 조회 (반 불일치·새로고침 풀림 원천 방지)
  const myGroup = useMemo(() => {
    if (!currentUser) return null;
    const mySid = normId(currentUser.studentId);
    return surveys.find((s) => (s.memberList || []).some((m) => normId(m.studentId) === mySid)) || null;
  }, [surveys, currentUser]);

  const activeClass = isTeacherMode ? teacherClass : (myGroup?.className || currentUser?.className || '1반');
  const classSurveys = useMemo(() => surveys.filter((s) => (s.className || '1반') === activeClass), [surveys, activeClass]);

  const currentPhase = classSettings[activeClass]?.phase || 1;
  const currentSurvey = useMemo(() => surveys.find((s) => s.id === selectedId) || null, [surveys, selectedId]);

  const myPartStats = useMemo(() => {
    if (!currentUser) return { totalAnswered: 0, openLeft: 0 };
    const mySid = normId(currentUser.studentId);
    const totalAnswered = classSurveys.filter((s) => (s.entries || []).some((e) => normId(e.studentId) === mySid)).length;
    const openLeft = classSurveys.filter((s) => {
      const ents = s.entries || [];
      const already = ents.some((e) => normId(e.studentId) === mySid);
      const closed = s.isLocked || ents.length >= MAX_SURVEY_RESPONSES || currentPhase === 2;
      return !already && !closed;
    }).length;
    return { totalAnswered, openLeft };
  }, [classSurveys, currentUser, currentPhase]);

  const handleCreateSurvey = async (e) => {
    e.preventDefault();
    if (creatingSubmit) return;
    if (!currentUser) return alert('로그인 정보가 없습니다. 다시 로그인해 주세요.');
    if (myGroup) {
      alert(`이미 [${myGroup.groupName}]에 소속되어 있습니다. 해당 모둠으로 이동합니다.`);
      setIsCreating(false);
      updateSelectedId(myGroup.id);
      return;
    }
    if (classSurveys.length >= MAX_GROUPS_PER_CLASS) {
      return alert(`우리 반은 최대 ${MAX_GROUPS_PER_CLASS}개 모둠까지만 개설할 수 있습니다.`);
    }

    const cleanGroupName = groupName.trim();
    const cleanTopic = topic.trim();
    const cleanPin = roomPin.trim();
    const cleanUnit = unit.trim().replace(/[()]/g, '');

    if (!cleanGroupName || !cleanTopic || !cleanPin) {
      return alert('모둠 이름, 비밀번호, 조사 주제를 모두 입력해 주세요.');
    }
    if (!cleanUnit || /\d/.test(cleanUnit)) {
      return alert('단위 칸에는 숫자를 빼고 순수 단위만 입력해 주세요! (예: 10분 X → 분 O)');
    }

    setCreatingSubmit(true);
    try {
      const randomGraphMission = Math.random() < 0.5 ? 'hist' : 'poly';
      const newDocPayload = {
        className: currentUser.className,
        groupName: cleanGroupName,
        leaderId: normId(currentUser.studentId),
        memberList: [{ studentId: normId(currentUser.studentId), studentName: currentUser.studentName.trim(), role: '모둠장' }],
        topic: cleanTopic,
        unit: cleanUnit,
        pin: cleanPin,
        isLocked: false,
        entries: [],
        classStart: 0,
        classWidth: 10,
        randomGraphMission,
        memberMissions: {},
        memberInterpretations: {},
        memberRubrics: {},
        memberSubmissions: {},
        likes: 0,
        comments: [],
        createdAt: Date.now()
      };

      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('서버 응답 지연(5초 초과). 새로고침 후 다시 시도해 주세요.')), 5000)
      );

      const docRef = await Promise.race([
        addDoc(collection(db, 'surveys'), newDocPayload),
        timeoutPromise
      ]);

      setGroupName('');
      setTopic('');
      setUnit('');
      setRoomPin('');
      setIsCreating(false);
      updateSelectedId(docRef.id);
    } catch (error) {
      console.error('모둠 생성 오류:', error);
      alert(`모둠 방 생성 실패: ${error.message}`);
    } finally {
      setCreatingSubmit(false);
    }
  };

  const handleJoinGroup = async (survey, e) => {
    e.stopPropagation();
    if (!currentUser || myGroup) return;
    const mySid = normId(currentUser.studentId);
    const members = survey.memberList || [];
    if (members.some((m) => normId(m.studentId) === mySid)) {
      updateSelectedId(survey.id);
      return;
    }
    if (members.length >= MAX_GROUP_MEMBERS) return alert(`모둠 정원(${MAX_GROUP_MEMBERS}명)이 가득 찼습니다.`);
    const pin = window.prompt(`[${survey.groupName}] 합류 비밀번호를 입력하세요.`);
    if (pin !== survey.pin && pin !== TEACHER_PIN) return pin !== null && alert('비밀번호 불일치');
    const cleanedMembers = members.filter((m) => normId(m.studentId) !== mySid);
    await updateDoc(doc(db, 'surveys', survey.id), {
      memberList: [...cleanedMembers, { studentId: mySid, studentName: currentUser.studentName.trim(), role: '모둠원' }]
    });
    updateSelectedId(survey.id);
  };

  const handleDeleteSurvey = async (survey, e) => {
    e.stopPropagation();
    const pin = window.prompt(`[${survey.groupName}] 삭제 비밀번호를 입력하세요.`);
    if (pin !== survey.pin && pin !== TEACHER_PIN) return pin !== null && alert('비밀번호 불일치');
    if (!window.confirm('정말 이 모둠의 모든 자료를 삭제할까요?')) return;
    await deleteDoc(doc(db, 'surveys', survey.id));
    if (selectedId === survey.id) updateSelectedId(null);
  };

  const handleOpenTeacherMode = () => {
    if (isTeacherMode) return setIsTeacherMode(false);
    const pin = window.prompt('교사 관리자 비밀번호를 입력하세요.');
    if (pin === TEACHER_PIN) { setIsTeacherMode(true); updateSelectedId(null); setIsCreating(false); }
    else if (pin !== null) alert('비밀번호가 틀렸습니다.');
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center text-slate-600">불러오는 중...</div>;

  if (!currentUser && !isTeacherMode) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-indigo-600 via-indigo-700 to-slate-900 flex items-center justify-center p-4">
        <div className="bg-white rounded-3xl max-w-md w-full p-8 shadow-2xl">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-2.5">
              <div className="bg-indigo-100 p-2.5 rounded-xl text-indigo-600"><BarChart3 className="w-7 h-7" /></div>
              <div>
                <h1 className="text-xl font-extrabold text-slate-900">문수중 통계 수행평가</h1>
                <p className="text-xs text-slate-500">중학교 1학년 수학 · 자료의 정리와 해석</p>
              </div>
            </div>
            <button onClick={handleOpenTeacherMode} className="text-xs font-bold text-slate-600 bg-slate-100 px-2.5 py-1.5 rounded-lg flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" /> 교사
            </button>
          </div>
          <div className="bg-indigo-50 border border-indigo-100 rounded-2xl p-4 mb-5 text-xs text-indigo-900 space-y-1">
            <p className="font-bold">📌 접속 안내</p>
            <p>• <strong>학번(4자리)</strong>과 <strong>이름</strong>을 입력하면 해당 반으로 자동 입장됩니다.</p>
            <p>• 2차시 수업에서도 동일 학번·이름으로 로그인하면 내 모둠 기록이 이어집니다.</p>
          </div>
          <form onSubmit={handleLogin} className="space-y-4">
            <input type="text" inputMode="numeric" maxLength={4} required placeholder="학번 4자리 (예: 1212)" value={loginId} onChange={(e) => setLoginId(e.target.value)} className="w-full border border-slate-300 rounded-xl px-4 py-3 text-base font-bold" />
            <input type="text" required placeholder="이름 (예: 홍길동)" value={loginName} onChange={(e) => setLoginName(e.target.value)} className="w-full border border-slate-300 rounded-xl px-4 py-3 text-base font-bold" />
            {loginError && <div className="bg-rose-50 text-rose-700 text-xs font-semibold p-3 rounded-xl flex items-center gap-2"><AlertCircle className="w-4 h-4 shrink-0" />{loginError}</div>}
            <button type="submit" className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3.5 rounded-xl text-base shadow-md">수행평가 입장하기 →</button>
          </form>
        </div>
      </div>
    );
  }

  const myMission = currentUser && myGroup ? getStudentMission(myGroup, currentUser.studentId) : {};

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800">
      <header className="bg-indigo-600 text-white shadow-sm no-print">
        <div className="max-w-6xl mx-auto px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 cursor-pointer" onClick={() => { updateSelectedId(null); setIsCreating(false); }}>
            <BarChart3 className="w-7 h-7 text-indigo-200" />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold">중1 수학 통계 수행평가</h1>
                <span className="text-xs font-extrabold bg-white/20 px-2 py-0.5 rounded">
                  {activeClass} · {currentPhase === 1 ? '1차시: 조사·수집' : '2차시: 정리·평가'}
                </span>
              </div>
              {currentUser && <p className="text-xs text-indigo-100">접속자: <strong>{currentUser.studentId} {currentUser.studentName}</strong> {myGroup ? `(${myGroup.groupName})` : '(미지정)'}</p>}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => setShowQrModal(true)} className="flex items-center gap-1 bg-indigo-500 hover:bg-indigo-400 px-3 py-2 rounded-lg text-xs font-semibold"><QrCode className="w-4 h-4" /> QR</button>
            <button onClick={handleOpenTeacherMode} className={`flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-semibold ${isTeacherMode ? 'bg-amber-400 text-slate-900' : 'bg-indigo-800 text-indigo-100'}`}>
              <ShieldCheck className="w-4 h-4" /> {isTeacherMode ? '교사 종료' : '교사 관리'}
            </button>
            {currentUser && <button onClick={handleLogout} className="flex items-center gap-1 bg-indigo-700 px-3 py-2 rounded-lg text-xs font-semibold"><LogOut className="w-3.5 h-3.5" /> 나가기</button>}
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6">
        {isTeacherMode && (
          <TeacherDashboard
            teacherClass={teacherClass}
            setTeacherClass={setTeacherClass}
            surveys={classSurveys}
            allSurveys={surveys}
            submissionsMap={submissionsMap}
            currentPhase={currentPhase}
            classSettings={classSettings}
          />
        )}

        {!isTeacherMode && currentUser && !isCreating && (
          <div className="bg-white rounded-2xl border border-slate-200 p-4 mb-5 flex flex-wrap items-center justify-between gap-4 shadow-sm no-print">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <div>
                <span className="font-bold text-slate-500">내 모둠: </span>
                {myGroup ? (
                  <button onClick={() => updateSelectedId(myGroup.id)} className="font-extrabold text-indigo-600 underline">{myGroup.groupName} 바로가기 →</button>
                ) : <span className="text-rose-600 font-bold">미지정 (아래 모둠 카드에서 [모둠 합류] 클릭)</span>}
              </div>
              <div>
                <span className="font-bold text-slate-500">설문 참여: </span>
                <strong className="text-emerald-600">{myPartStats.totalAnswered}회 완료</strong>
                <span className="text-slate-400 ml-1">(6회 이상 또는 남은 빈방 모두 참여 시 만점)</span>
              </div>
              {myGroup && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="font-bold text-slate-500 mr-0.5">내 미션:</span>
                  <Badge label="줄기와잎" done={myMission.stem} />
                  <Badge label="도수분포표" done={myMission.table} />
                  <Badge label={myGroup.randomGraphMission === 'poly' ? '다각형(랜덤)' : '히스토그램(랜덤)'} done={myMission[myGroup.randomGraphMission || 'hist']} />
                </div>
              )}
            </div>
            {!selectedId && !myGroup && currentPhase === 1 && classSurveys.length < MAX_GROUPS_PER_CLASS && (
              <button onClick={() => setIsCreating(true)} className="flex items-center gap-1.5 bg-indigo-600 text-white font-bold px-4 py-2 rounded-xl text-xs shadow">
                <Plus className="w-4 h-4" /> 새 모둠·주제 만들기
              </button>
            )}
          </div>
        )}

        {!isTeacherMode && isCreating && currentUser && (
          <div className="max-w-xl mx-auto bg-white rounded-2xl border border-slate-200 p-6">
            <button onClick={() => { setIsCreating(false); setCreatingSubmit(false); }} className="flex items-center gap-1 text-sm text-slate-500 mb-4"><ArrowLeft className="w-4 h-4" /> 돌아가기</button>
            <h2 className="text-xl font-bold mb-2">[{currentUser.className}] 새 모둠 개설 ({classSurveys.length + 1}/{MAX_GROUPS_PER_CLASS}모둠)</h2>
            {classSurveys.length > 0 && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 mb-4 text-xs text-slate-700">
                <p className="font-bold text-indigo-700 mb-1">📌 현재 개설된 우리 반 모둠 목록 (주제가 겹치지 않게 정하세요):</p>
                {classSurveys.map((s) => <div key={s.id}>• {s.groupName}: {s.topic}</div>)}
              </div>
            )}
            <form onSubmit={handleCreateSurvey} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">모둠 이름 *</label>
                  <input type="text" required placeholder="예: 1모둠" value={groupName} onChange={(e) => setGroupName(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3.5 py-2.5 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">방 비밀번호 (4자리) *</label>
                  <input type="text" required maxLength={6} placeholder="예: 1234" value={roomPin} onChange={(e) => setRoomPin(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3.5 py-2.5 text-sm" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">조사 주제 *</label>
                <input type="text" required placeholder="예: 하루 평균 식사 시간, 일주일 독서량" value={topic} onChange={(e) => setTopic(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3.5 py-2.5 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">측정 단위 선택 또는 직접 입력 (숫자 입력 금지!) *</label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {UNIT_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setUnit(preset)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition ${
                        unit === preset ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-indigo-50'
                      }`}
                    >
                      ({preset})
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  required
                  placeholder="위 버튼 선택 또는 순수 단위만 입력 (예: 분)"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value.replace(/[0-9]/g, ''))}
                  className="w-full border border-slate-300 rounded-lg px-3.5 py-2.5 text-sm font-bold"
                />
                <p className="text-[11px] text-rose-600 mt-1">※ '10분'처럼 숫자를 쓰지 말고 '분'만 입력하세요!</p>
              </div>
              <button
                type="submit"
                disabled={creatingSubmit}
                className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-400 text-white font-bold py-3 rounded-xl text-sm transition"
              >
                {creatingSubmit ? '모둠 방 생성 중...' : '모둠 방 생성하기'}
              </button>
            </form>
          </div>
        )}

        {!isTeacherMode && !isCreating && !currentSurvey && currentUser && (
          <div>
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-xl font-bold">{activeClass} 모둠 목록 ({classSurveys.length}/{MAX_GROUPS_PER_CLASS}모둠)</h2>
              <span className="text-xs text-slate-500">모둠당 최대 {MAX_SURVEY_RESPONSES}명 컷 · 인당 최대 {MAX_USER_PARTICIPATIONS}회 참여</span>
            </div>
            {classSurveys.length === 0 ? (
              <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-12 text-center">
                <Users className="w-12 h-12 text-slate-300 mx-auto mb-3" />
                <p className="font-semibold text-slate-700 mb-4">아직 개설된 모둠이 없습니다.</p>
                {currentPhase === 1 && <button onClick={() => setIsCreating(true)} className="bg-indigo-600 text-white font-semibold px-5 py-2.5 rounded-xl text-sm">+ 새 모둠·주제 만들기</button>}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {classSurveys.map((s) => {
                  const entries = s.entries || [];
                  const members = s.memberList || [];
                  const mySid = normId(currentUser.studentId);
                  const isMyGroup = members.some((m) => normId(m.studentId) === mySid);
                  const iAnswered = entries.some((ent) => normId(ent.studentId) === mySid);
                  const isFull = entries.length >= MAX_SURVEY_RESPONSES;
                  return (
                    <div key={s.id} onClick={() => updateSelectedId(s.id)} className={`bg-white rounded-2xl border p-5 hover:shadow-md transition cursor-pointer flex flex-col justify-between ${isMyGroup ? 'border-indigo-500 ring-2 ring-indigo-100' : 'border-slate-200'}`}>
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-bold bg-indigo-50 text-indigo-700 px-2.5 py-1 rounded">{s.groupName} ({members.length}/{MAX_GROUP_MEMBERS}명)</span>
                            {isMyGroup && <span className="text-xs font-bold bg-indigo-600 text-white px-2 py-0.5 rounded">내 모둠</span>}
                            {iAnswered ? <span className="text-xs font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded">✓ 참여완료</span> : (!isFull && !s.isLocked && currentPhase === 1 && <span className="text-xs font-bold bg-rose-100 text-rose-700 px-2 py-0.5 rounded">미참여</span>)}
                            {(s.isLocked || isFull || currentPhase === 2) && <span className="text-xs font-semibold bg-amber-100 text-amber-800 px-2 py-0.5 rounded flex items-center gap-1"><Lock className="w-3 h-3" /> {isFull ? '25명 마감' : '설문 종료'}</span>}
                          </div>
                          <button onClick={(e) => handleDeleteSurvey(s, e)} className="text-slate-400 hover:text-rose-500 p-1"><Trash2 className="w-4 h-4" /></button>
                        </div>
                        <h3 className="font-bold text-lg text-slate-800 mb-1">{s.topic}</h3>
                        <p className="text-xs text-slate-500 mb-3">모둠원: {members.map((m) => `${normId(m.studentId)} ${m.studentName}`).join(', ')}</p>
                      </div>
                      <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                        <div className="flex items-center gap-3 text-slate-600">
                          <span>응답: <strong className="text-indigo-600">{entries.length}/{MAX_SURVEY_RESPONSES}명</strong></span>
                          <span className="flex items-center gap-0.5 text-rose-500"><Heart className="w-3.5 h-3.5 fill-rose-500" /> {s.likes || 0}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          {!myGroup && members.length < MAX_GROUP_MEMBERS && (
                            <button onClick={(e) => handleJoinGroup(s, e)} className="flex items-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-2.5 py-1 rounded-lg">
                              <UserPlus className="w-3.5 h-3.5" /> 모둠 합류
                            </button>
                          )}
                          <span className="text-indigo-600 font-bold text-sm">입장 →</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {!isTeacherMode && !isCreating && currentSurvey && currentUser && (
          <SurveyWorkspace
            survey={currentSurvey}
            classSurveys={classSurveys}
            submissionsMap={submissionsMap}
            currentUser={currentUser}
            currentPhase={currentPhase}
            myTotalAnswered={myPartStats.totalAnswered}
            onBack={() => updateSelectedId(null)}
          />
        )}
      </main>

      {showQrModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-6 text-center relative">
            <button onClick={() => setShowQrModal(false)} className="absolute right-4 top-4 text-slate-400"><X className="w-5 h-5" /></button>
            <h3 className="font-bold text-lg mb-3">학생 접속용 QR코드</h3>
            <img src={`https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(window.location.href)}`} alt="QR" className="w-52 h-52 mx-auto mb-3 border rounded-xl p-2" />
            <p className="text-xs text-slate-600 break-all bg-slate-100 p-2 rounded font-mono">{window.location.href}</p>
          </div>
        </div>
      )}
    </div>
  );
}

function RawDataReferencePanel({ entries, unit }) {
  const [sortAsc, setSortAsc] = useState(true);
  if (!entries || entries.length === 0) return null;

  const list = useMemo(() => {
    const arr = entries.map((e) => Number(e.value));
    return sortAsc ? arr.sort((a, b) => a - b) : arr;
  }, [entries, sortAsc]);

  return (
    <div className="bg-slate-100/90 border border-slate-300 rounded-2xl p-4 mb-5 no-print">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-extrabold bg-slate-800 text-white px-2.5 py-0.5 rounded">
            📋 수집된 원 자료 ({entries.length}명)
          </span>
          <span className="text-xs text-slate-500">아래 수치를 보며 표와 그래프를 완성하세요</span>
        </div>
        <button
          type="button"
          onClick={() => setSortAsc(!sortAsc)}
          className={`text-xs font-bold px-2.5 py-1 rounded-lg border transition ${
            sortAsc
              ? 'bg-indigo-600 text-white border-indigo-600'
              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
          }`}
        >
          {sortAsc ? '✓ 작은 값부터 정렬됨' : '입력 순서대로 보기'}
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {list.map((val, i) => (
          <span
            key={i}
            className="bg-white border border-slate-300 px-2.5 py-1 rounded-lg text-xs font-extrabold text-slate-800"
          >
            {val}{unit}
          </span>
        ))}
      </div>
    </div>
  );
}

function SurveyWorkspace({ survey, classSurveys, submissionsMap, currentUser, currentPhase, myTotalAnswered, onBack }) {
  const [activeTab, setActiveTab] = useState('vote');
  const [singleVal, setSingleVal] = useState('');
  const [sortAsc, setSortAsc] = useState(false);
  const [classStart, setClassStart] = useState(survey.classStart ?? 0);
  const [classWidth, setClassWidth] = useState(survey.classWidth ?? 10);
  const [myInterpretation, setMyInterpretation] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const [commentInput, setCommentInput] = useState('');

  const mySid = normId(currentUser.studentId);
  const mySavedText = getStudentInterpretation(survey, mySid);

  useEffect(() => {
    setClassStart(survey.classStart ?? 0);
    setClassWidth(survey.classWidth ?? 10);
  }, [survey.id, survey.classStart, survey.classWidth]);

  useEffect(() => {
    setMyInterpretation(mySavedText);
  }, [survey.id, mySid, mySavedText]);

  const entries = survey.entries || [];
  const members = survey.memberList || [];
  const values = useMemo(() => entries.map((e) => Number(e.value)), [entries]);
  const isMember = members.some((m) => normId(m.studentId) === mySid);
  const isLeader = normId(survey.leaderId) === mySid;
  const isSurveyClosed = survey.isLocked || entries.length >= MAX_SURVEY_RESPONSES || currentPhase === 2;
  const randomGraphMission = survey.randomGraphMission || 'hist';
  const myMission = getStudentMission(survey, mySid);

  const handleToggleLock = async () => {
    if (currentPhase === 2) return alert('2차시 단계에서는 투표를 다시 열 수 없습니다.');
    if (!survey.isLocked) {
      if (!window.confirm('설문 수집을 종료(마감)할까요?\n마감하면 더 이상 새 응답이 들어오지 않아 표와 상대도수를 안정적으로 계산할 수 있습니다.')) return;
      await updateDoc(doc(db, 'surveys', survey.id), { isLocked: true });
    } else {
      const pin = window.prompt('마감된 설문을 다시 열려면 모둠 비밀번호 또는 교사 비밀번호를 입력하세요.');
      if (pin !== survey.pin && pin !== TEACHER_PIN) return pin !== null && alert('비밀번호 불일치');
      await updateDoc(doc(db, 'surveys', survey.id), { isLocked: false });
    }
  };

  const handleKickMember = async (target) => {
    if (!isLeader) return alert('모둠장만 모둠원을 제외할 수 있습니다.');
    const targetSid = normId(target.studentId);
    if (targetSid === normId(survey.leaderId)) return alert('모둠장은 강퇴할 수 없습니다.');
    const pin = window.prompt(`[${target.studentName}] 강퇴 비밀번호를 입력하세요.`);
    if (pin !== survey.pin && pin !== TEACHER_PIN) return pin !== null && alert('비밀번호 불일치');
    await updateDoc(doc(db, 'surveys', survey.id), {
      memberList: members.filter((m) => normId(m.studentId) !== targetSid)
    });
  };

  const handleAddVote = async (e) => {
    e.preventDefault();
    if (isSurveyClosed || entries.length >= MAX_SURVEY_RESPONSES) return alert('종료(마감)된 설문입니다.');
    if (myTotalAnswered >= MAX_USER_PARTICIPATIONS) return alert(`인당 최대 ${MAX_USER_PARTICIPATIONS}회까지만 참여 가능합니다.`);
    const num = Number(singleVal);
    if (singleVal.trim() === '' || isNaN(num)) return;
    if (entries.some((item) => normId(item.studentId) === mySid)) return alert('이미 응답했습니다.');
    await updateDoc(doc(db, 'surveys', survey.id), {
      entries: arrayUnion({ studentId: mySid, studentName: currentUser.studentName.trim(), value: num })
    });
    setSingleVal('');
  };

  const handleRemoveEntry = async (idx) => {
    const pin = window.prompt('응답 삭제 비밀번호를 입력하세요.');
    if (pin !== survey.pin && pin !== TEACHER_PIN) return pin !== null && alert('비밀번호 불일치');
    await updateDoc(doc(db, 'surveys', survey.id), { entries: entries.filter((_, i) => i !== idx) });
  };

  const handleSaveClassSetting = async () => {
    await updateDoc(doc(db, 'surveys', survey.id), {
      classStart: Number(classStart),
      classWidth: Math.max(1, Number(classWidth))
    });
    setSavedNotice(true); setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleSaveMyInterpretation = async () => {
    await updateDoc(doc(db, 'surveys', survey.id), {
      [`memberInterpretations.${mySid}`]: myInterpretation
    });
    setSavedNotice(true); setTimeout(() => setSavedNotice(false), 2000);
  };

  const handleCompleteMyMission = async (key) => {
    const updated = { ...myMission, [key]: true };
    await updateDoc(doc(db, 'surveys', survey.id), {
      [`memberMissions.${mySid}`]: updated
    });
  };

  const stats = useMemo(() => computeStats(values), [values]);
  const stemAndLeaf = useMemo(() => {
    if (values.length === 0) return [];
    const map = {};
    values.forEach((v) => {
      const iv = Math.floor(Math.abs(v));
      const stem = Math.floor(iv / 10);
      if (!map[stem]) map[stem] = [];
      map[stem].push(iv % 10);
    });
    return Object.keys(map).map(Number).sort((a, b) => a - b).map((stem) => ({ stem, leaves: map[stem].sort((a, b) => a - b) }));
  }, [values]);

  const freqTable = useMemo(() => buildFreqTable({ ...survey, classStart, classWidth }), [survey, classStart, classWidth]);
  const displayedEntries = useMemo(() => {
    const idxed = entries.map((item, idx) => ({ ...item, idx }));
    return sortAsc ? idxed.sort((a, b) => Number(a.value) - Number(b.value)) : idxed;
  }, [entries, sortAsc]);

  const iAlreadyVoted = entries.some((item) => normId(item.studentId) === mySid);

  return (
    <div>
      <div className="mb-5 no-print">
        <button onClick={onBack} className="flex items-center gap-1 text-sm text-slate-500 mb-3"><ArrowLeft className="w-4 h-4" /> 목록으로</button>
        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100">
            <div>
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="text-xs font-bold bg-indigo-100 text-indigo-700 px-2.5 py-0.5 rounded">{survey.className} · {survey.groupName}</span>
                <span className={`text-xs font-bold px-2.5 py-0.5 rounded flex items-center gap-1 ${isSurveyClosed ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>
                  {isSurveyClosed ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />} {isSurveyClosed ? '설문 종료됨' : '설문 진행 중'}
                </span>
              </div>
              <h2 className="text-xl font-bold">{survey.topic}</h2>
              <p className="text-xs text-slate-500">단위: ({survey.unit}) · 응답: {values.length}/{MAX_SURVEY_RESPONSES}명</p>
            </div>
            <div className="flex flex-wrap gap-1.5 bg-slate-100 p-1.5 rounded-xl">
              <TabBtn active={activeTab === 'vote'} onClick={() => setActiveTab('vote')} icon={<Send className="w-3.5 h-3.5" />} label="1. 설문" />
              <TabBtn active={activeTab === 'stem'} onClick={() => setActiveTab('stem')} icon={<ListOrdered className="w-3.5 h-3.5" />} label="2. 줄기와잎" />
              <TabBtn active={activeTab === 'freq'} onClick={() => setActiveTab('freq')} icon={<Table2 className="w-3.5 h-3.5" />} label="3. 표·그래프" />
              <TabBtn active={activeTab === 'report'} onClick={() => setActiveTab('report')} icon={<FileText className="w-3.5 h-3.5" />} label="4. 개인 해석 결과서" />
              {isMember && <TabBtn active={activeTab === 'individual'} onClick={() => setActiveTab('individual')} icon={<Award className="w-3.5 h-3.5" />} label="5. 개인평가" />}
            </div>
          </div>
          <div className="pt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-slate-500">모둠원:</span>
              {members.map((m) => (
                <span key={normId(m.studentId)} className="inline-flex items-center gap-1 bg-slate-100 px-2.5 py-1 rounded-lg">
                  {normId(m.studentId)} {m.studentName}
                  {isLeader && normId(m.studentId) !== normId(survey.leaderId) && (
                    <button onClick={() => handleKickMember(m)} title="모둠장 전용 강퇴" className="text-rose-500 ml-0.5"><UserMinus className="w-3.5 h-3.5" /></button>
                  )}
                </span>
              ))}
            </div>
            {isMember && <span className="text-indigo-700 font-bold">🎯 내 개별 과제: 줄기와잎(필수) + 도수분포표(필수) + {randomGraphMission === 'poly' ? '다각형(랜덤)' : '히스토그램(랜덤)'}</span>}
          </div>
        </div>
      </div>

      {activeTab === 'vote' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <h3 className="font-bold text-base mb-2">내 응답 제출하기</h3>
              {iAlreadyVoted ? (
                <div className="bg-emerald-50 text-emerald-800 p-4 rounded-xl text-xs font-bold">✓ 이미 응답했습니다!</div>
              ) : isSurveyClosed ? (
                <div className="bg-amber-50 text-amber-800 p-4 rounded-xl text-xs font-bold">설문이 종료(마감)되었습니다.</div>
              ) : myTotalAnswered >= MAX_USER_PARTICIPATIONS ? (
                <div className="bg-amber-50 text-amber-800 p-4 rounded-xl text-xs font-bold">최대 {MAX_USER_PARTICIPATIONS}회 참여 완료</div>
              ) : (
                <form onSubmit={handleAddVote} className="flex gap-2">
                  <input type="number" step="any" required placeholder={`숫자만 (${survey.unit})`} value={singleVal} onChange={(e) => setSingleVal(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-bold" />
                  <button type="submit" className="bg-indigo-600 text-white font-bold px-4 py-2 rounded-lg text-sm shrink-0">제출</button>
                </form>
              )}
            </div>

            {isMember && (
              <div className="bg-white rounded-2xl border border-slate-200 p-5">
                <h4 className="font-bold text-sm mb-1">설문 수집 마감 제어</h4>
                <p className="text-xs text-slate-500 mb-3">
                  충분한 인원이 모였으면 아래 버튼을 눌러 설문을 종료하세요. 종료해야 표·상대도수 계산 중 숫자가 바뀌지 않습니다.
                </p>
                {!isSurveyClosed ? (
                  <button
                    type="button"
                    onClick={handleToggleLock}
                    className="w-full flex items-center justify-center gap-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold py-2.5 rounded-xl text-xs shadow-sm"
                  >
                    <Lock className="w-4 h-4" /> 1. 설문 수집 종료(마감)하기
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleToggleLock}
                    className="w-full flex items-center justify-center gap-1.5 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold py-2.5 rounded-xl text-xs"
                  >
                    <Unlock className="w-4 h-4" /> 설문 종료됨 (다시 열기)
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="md:col-span-2 bg-white rounded-2xl border border-slate-200 p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-bold text-base">수집된 자료 ({entries.length}/{MAX_SURVEY_RESPONSES}명)</h3>
              <button onClick={() => setSortAsc(!sortAsc)} className="text-xs font-semibold px-3 py-1.5 rounded-lg border">{sortAsc ? '✓ 크기순 정렬됨' : '크기순 정렬'}</button>
            </div>
            <div className="flex flex-wrap gap-2 mb-5">
              {displayedEntries.map((item) => (
                <button key={`${item.idx}-${normId(item.studentId)}`} onClick={() => handleRemoveEntry(item.idx)} className="bg-slate-100 hover:bg-rose-50 border px-3 py-1.5 rounded-xl text-left">
                  <span className="block text-[10px] text-slate-400">{normId(item.studentId)} {item.studentName}</span>
                  <span className="font-bold text-sm">{item.value}{survey.unit}</span>
                </button>
              ))}
            </div>
            {stats && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t">
                <StatBox label="인원" value={`${stats.n}명`} />
                <StatBox label="평균" value={`${stats.mean}${survey.unit}`} />
                <StatBox label="중앙값" value={`${stats.median}${survey.unit}`} />
                <StatBox label="최빈값" value={stats.modeText} />
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'stem' && (
        <div>
          {isMember && !isSurveyClosed && entries.length > 0 && (
            <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3.5 mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-900">
              <span>⚠️ 설문이 아직 진행 중이라 친구들이 응답하면 자료 개수가 바뀔 수 있습니다. 먼저 설문을 종료하세요!</span>
              <button onClick={handleToggleLock} className="bg-rose-600 text-white font-bold px-3 py-1.5 rounded-lg shrink-0">지금 설문 종료하기</button>
            </div>
          )}
          <RawDataReferencePanel entries={entries} unit={survey.unit} />
          <StemSection survey={survey} stemAndLeaf={stemAndLeaf} isMember={isMember} isCompleted={!!myMission.stem} onComplete={() => handleCompleteMyMission('stem')} />
        </div>
      )}

      {activeTab === 'freq' && (
        <div className="space-y-6">
          {isMember && !isSurveyClosed && entries.length > 0 && (
            <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-900">
              <span>⚠️ 설문이 아직 진행 중이라 새 응답이 들어오면 <strong>상대도수</strong> 정답이 바뀔 수 있습니다!</span>
              <button onClick={handleToggleLock} className="bg-rose-600 text-white font-bold px-3 py-1.5 rounded-lg shrink-0">지금 설문 종료하기</button>
            </div>
          )}
          <RawDataReferencePanel entries={entries} unit={survey.unit} />
          {isMember && (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-wrap items-end justify-between gap-4">
              <div className="flex flex-wrap items-end gap-4">
                <div>
                  <label className="block text-xs font-bold mb-1">첫 계급 시작값 (예: 키는 150)</label>
                  <input type="number" value={classStart} onChange={(e) => setClassStart(Number(e.target.value))} className="w-28 border rounded-lg px-3 py-1.5 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-bold mb-1">계급의 크기</label>
                  <input type="number" min={1} value={classWidth} onChange={(e) => setClassWidth(Math.max(1, Number(e.target.value)))} className="w-24 border rounded-lg px-3 py-1.5 text-sm" />
                </div>
                <button onClick={handleSaveClassSetting} className="bg-indigo-600 text-white text-sm font-semibold px-4 py-1.5 rounded-lg">계급 확정</button>
                {savedNotice && <span className="text-xs text-emerald-600 font-bold">✓ 저장됨</span>}
              </div>
              {stats && <p className="text-xs text-slate-500">최솟값: <strong>{stats.min}</strong> / 최댓값: <strong>{stats.max}</strong></p>}
            </div>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <FreqTableSection survey={survey} freqTable={freqTable} totalCount={values.length} isMember={isMember} isCompleted={!!myMission.table} onComplete={() => handleCompleteMyMission('table')} />
            <GraphSection survey={survey} freqTable={freqTable} isMember={isMember} randomGraphMission={randomGraphMission} isHistCompleted={!!myMission.hist} isPolyCompleted={!!myMission.poly} onCompleteHist={() => handleCompleteMyMission('hist')} onCompletePoly={() => handleCompleteMyMission('poly')} />
          </div>
        </div>
      )}

      {activeTab === 'report' && (
        <div className="space-y-6">
          {isMember && (
            <div className="bg-white rounded-2xl border border-slate-200 p-6 no-print">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <h3 className="font-bold text-lg flex items-center gap-1.5">
                  <Sparkles className="w-5 h-5 text-indigo-600" />
                  [{mySid} {currentUser.studentName}] 개인 자료 해석 작성하기
                </h3>
                <span className="text-xs font-bold bg-indigo-50 text-indigo-700 px-2.5 py-1 rounded">
                  🔒 내 학번 전용 저장 (친구 화면에 덮어쓰이지 않음)
                </span>
              </div>
              <div className="flex flex-wrap gap-2 mb-3">
                {GUIDE_TEMPLATES.map((tpl) => (
                  <button key={tpl.label} type="button" onClick={() => setMyInterpretation((p) => p + tpl.text)} className="text-xs bg-indigo-50 text-indigo-700 font-semibold px-3 py-1.5 rounded-lg border border-indigo-200">+ {tpl.label}</button>
                ))}
              </div>
              <textarea
                rows={5}
                value={myInterpretation}
                onChange={(e) => setMyInterpretation(e.target.value)}
                placeholder="우리 모둠이 수집한 표와 그래프를 보고 내가 분석한 통계적 해석을 작성하세요..."
                className="w-full border rounded-xl p-3 text-sm mb-3"
              />
              <div className="flex justify-between">
                <button onClick={handleSaveMyInterpretation} className="bg-indigo-600 text-white font-semibold px-5 py-2 rounded-xl text-sm">내 해석 결과서 저장하기 {savedNotice && '✓'}</button>
                <button onClick={() => window.print()} className="bg-slate-800 text-white font-semibold px-5 py-2 rounded-xl text-sm flex items-center gap-1"><Printer className="w-4 h-4" /> 인쇄/PDF</button>
              </div>
            </div>
          )}

          <div className="bg-white rounded-2xl border-2 border-slate-300 p-8">
            <div className="border-b-2 border-slate-800 pb-4 mb-6 flex justify-between items-end">
              <div>
                <p className="text-xs font-bold text-indigo-600">중1 수학 통계 수행평가 개인 해석 결과서 ({survey.className})</p>
                <h2 className="text-2xl font-extrabold">{survey.topic}</h2>
              </div>
              <div className="text-right text-sm">
                {isMember ? (
                  <>
                    <p className="font-extrabold text-indigo-700 text-base">{mySid} {currentUser.studentName}</p>
                    <p className="text-xs text-slate-500">소속: {survey.groupName}</p>
                  </>
                ) : (
                  <>
                    <p className="font-bold">{survey.groupName}</p>
                    <p className="text-xs text-slate-600">{members.map((m) => `${normId(m.studentId)} ${m.studentName}`).join(', ')}</p>
                  </>
                )}
              </div>
            </div>

            {stats && (
              <div className="grid grid-cols-4 gap-3 mb-6">
                <StatBox label="조사 인원" value={`${stats.n}명`} />
                <StatBox label="평균" value={`${stats.mean}${survey.unit}`} />
                <StatBox label="중앙값" value={`${stats.median}${survey.unit}`} />
                <StatBox label="최빈값" value={stats.modeText} />
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">
              <div>
                <h4 className="font-bold text-sm mb-2">1. 도수분포표</h4>
                <table className="w-full text-xs text-center border border-slate-400">
                  <thead className="bg-slate-100 font-bold border-b border-slate-400">
                    <tr><th className="py-1.5 border-r">계급</th><th className="py-1.5 border-r">계급값</th><th className="py-1.5 border-r">도수</th><th className="py-1.5">상대도수</th></tr>
                  </thead>
                  <tbody className="divide-y">
                    {freqTable.map((r, i) => <tr key={i}><td className="py-1 border-r">{r.min}~{r.max}</td><td className="py-1 border-r">{r.mid}</td><td className="py-1 border-r font-bold">{r.count}</td><td className="py-1">{r.relFreq.toFixed(2)}</td></tr>)}
                  </tbody>
                </table>
              </div>
              <div>
                <h4 className="font-bold text-sm mb-2">2. 히스토그램 & 도수분포다각형</h4>
                <ChartSvg rows={freqTable} unit={survey.unit} showHist={true} showPoly={true} />
              </div>
            </div>

            {isMember ? (
              <div>
                <h4 className="font-bold text-sm mb-2">3. {currentUser.studentName} 학생의 자료 해석 및 결론</h4>
                <div className="min-h-[110px] border rounded-xl p-4 bg-slate-50 text-sm whitespace-pre-wrap leading-relaxed">
                  {myInterpretation || '아직 작성된 개인 자료 해석이 없습니다.'}
                </div>
              </div>
            ) : (
              <div>
                <h4 className="font-bold text-sm mb-2">3. 모둠원별 자료 해석 결과서 모음</h4>
                <div className="space-y-2.5">
                  {members.map((m) => {
                    const mSid = normId(m.studentId);
                    const txt = getStudentInterpretation(survey, mSid);
                    return (
                      <div key={mSid} className="border rounded-xl p-3.5 bg-slate-50 text-xs">
                        <span className="font-bold text-indigo-700 block mb-1">{mSid} {m.studentName}</span>
                        <p className="whitespace-pre-wrap text-slate-700">{txt || '미작성'}</p>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border p-5 no-print">
            <div className="flex justify-between mb-3">
              <h4 className="font-bold text-sm flex items-center gap-1"><MessageSquare className="w-4 h-4 text-indigo-600" /> 친구들 피드백</h4>
              <button onClick={() => updateDoc(doc(db, 'surveys', survey.id), { likes: (survey.likes || 0) + 1 })} className="bg-rose-50 text-rose-600 font-bold px-3 py-1 rounded-full text-xs flex items-center gap-1"><Heart className="w-3.5 h-3.5 fill-rose-500" /> {survey.likes || 0}</button>
            </div>
            <form onSubmit={async (e) => { e.preventDefault(); if (!commentInput.trim()) return; await updateDoc(doc(db, 'surveys', survey.id), { comments: arrayUnion(`${currentUser.studentName}: ${commentInput.trim()}`) }); setCommentInput(''); }} className="flex gap-2 mb-3">
              <input type="text" placeholder="피드백 입력..." value={commentInput} onChange={(e) => setCommentInput(e.target.value)} className="w-full border rounded-lg px-3 py-1.5 text-sm" />
              <button type="submit" className="bg-slate-800 text-white px-4 py-1.5 rounded-lg text-sm shrink-0">등록</button>
            </form>
            <div className="space-y-1.5">{(survey.comments || []).map((c, i) => <div key={i} className="bg-slate-50 border rounded-lg px-3 py-1.5 text-xs">{c}</div>)}</div>
          </div>
        </div>
      )}

      {activeTab === 'individual' && isMember && (
        <IndividualTab
          survey={survey}
          classSurveys={classSurveys}
          submissionsMap={submissionsMap}
          currentUser={currentUser}
          currentPhase={currentPhase}
          stats={stats}
          freqTable={freqTable}
        />
      )}
    </div>
  );
}

function StemSection({ survey, stemAndLeaf, isMember, isCompleted, onComplete }) {
  const [userLeaves, setUserLeaves] = useState({});
  const [err, setErr] = useState('');
  if (stemAndLeaf.length === 0) return <div className="bg-white rounded-2xl border p-10 text-center text-slate-400 text-sm">먼저 설문 자료를 입력해 주세요.</div>;
  if (isCompleted || !isMember) {
    return (
      <div className="bg-white rounded-2xl border p-6">
        <div className="flex justify-between items-center mb-4">
          <h3 className="font-bold text-lg">줄기와 잎 그림 {isCompleted && <span className="text-xs bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full ml-2">✓ 내 미션 통과(6점)</span>}</h3>
          <span className="text-xs bg-amber-50 text-amber-800 px-3 py-1 rounded-lg">범례: {stemAndLeaf[0].stem} | {stemAndLeaf[0].leaves[0]} = {stemAndLeaf[0].stem * 10 + stemAndLeaf[0].leaves[0]}{survey.unit}</span>
        </div>
        <table className="max-w-md mx-auto w-full text-center border rounded-xl overflow-hidden">
          <thead className="bg-indigo-50 font-bold text-sm border-b"><tr><th className="w-24 py-2.5 border-r-2 border-indigo-400">줄기</th><th className="py-2.5 text-left pl-6">잎</th></tr></thead>
          <tbody className="divide-y">{stemAndLeaf.map((r) => <tr key={r.stem}><td className="py-2.5 font-bold text-indigo-700 border-r-2 border-indigo-400 bg-slate-50">{r.stem}</td><td className="py-2.5 text-left pl-6 tracking-[0.4em] font-medium">{r.leaves.join(' ')}</td></tr>)}</tbody>
        </table>
      </div>
    );
  }
  const check = () => {
    for (const r of stemAndLeaf) {
      const arr = (userLeaves[r.stem] || '').trim().split(/[\s,]+/).filter(Boolean).map(Number);
      if (arr.length !== r.leaves.length || arr.some((v, i) => v !== r.leaves[i])) return setErr(`줄기 [${r.stem}]의 잎 숫자 또는 크기순 정렬을 확인하세요.`);
    }
    setErr(''); onComplete(); alert('내 줄기와 잎 그림 미션 통과! (6점 획득)');
  };
  return (
    <div className="bg-white rounded-2xl border-2 border-amber-400 p-6">
      <span className="text-xs font-extrabold bg-amber-500 text-white px-2.5 py-0.5 rounded">개인별 필수 제작 (6점)</span>
      <h3 className="font-bold text-lg mt-1 mb-1">줄기와 잎 그림 직접 완성하기</h3>
      <p className="text-xs text-slate-500 mb-4">각 줄기의 잎(일의 자리)을 작은 값부터 띄어쓰기로 입력하세요. (예: 1 3 5)</p>
      <table className="max-w-md mx-auto w-full text-center border mb-4">
        <thead className="bg-indigo-50 font-bold text-sm border-b"><tr><th className="w-24 py-2 border-r-2 border-indigo-400">줄기</th><th className="py-2 text-left pl-4">잎 입력</th></tr></thead>
        <tbody className="divide-y">{stemAndLeaf.map((r) => <tr key={r.stem}><td className="py-2 font-bold border-r-2 border-indigo-400 bg-slate-50">{r.stem}</td><td className="p-2"><input type="text" value={userLeaves[r.stem] || ''} onChange={(e) => setUserLeaves({ ...userLeaves, [r.stem]: e.target.value })} className="w-full border rounded px-3 py-1 text-sm font-mono" /></td></tr>)}</tbody>
      </table>
      {err && <p className="text-center text-xs font-bold text-rose-600 mb-2">{err}</p>}
      <div className="text-center"><button onClick={check} className="bg-indigo-600 text-white font-bold px-6 py-2 rounded-xl text-sm">정답 확인</button></div>
    </div>
  );
}

function FreqTableSection({ survey, freqTable, totalCount, isMember, isCompleted, onComplete }) {
  const [inputs, setInputs] = useState({});
  const [err, setErr] = useState('');
  if (freqTable.length === 0) return <div className="bg-white rounded-2xl border p-5 text-center text-slate-400 text-sm">자료 없음</div>;
  if (isCompleted || !isMember) {
    return (
      <div className="bg-white rounded-2xl border p-5">
        <div className="flex justify-between items-center mb-3">
          <h3 className="font-bold text-base">도수분포표 및 상대도수</h3>
          {isCompleted && <span className="text-xs bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full font-bold">✓ 내 미션 통과(7점)</span>}
        </div>
        <table className="w-full text-xs text-center border">
          <thead className="bg-slate-100 font-bold border-b"><tr><th className="py-2 border-r">계급({survey.unit})</th><th className="py-2 border-r">계급값</th><th className="py-2 border-r">도수</th><th className="py-2">상대도수</th></tr></thead>
          <tbody className="divide-y">
            {freqTable.map((r, i) => <tr key={i}><td className="py-1.5 border-r">{r.min}~{r.max}</td><td className="py-1.5 border-r">{r.mid}</td><td className="py-1.5 border-r font-bold text-indigo-600">{r.count}</td><td className="py-1.5">{r.relFreq.toFixed(2)}</td></tr>)}
            <tr className="bg-indigo-50 font-bold"><td className="py-1.5 border-r">합계</td><td className="py-1.5 border-r">-</td><td className="py-1.5 border-r">{totalCount}</td><td className="py-1.5">1.00</td></tr>
          </tbody>
        </table>
      </div>
    );
  }
  const check = () => {
    for (let i = 0; i < freqTable.length; i++) {
      const r = freqTable[i]; const row = inputs[i] || {};
      if (Math.abs(Number(row.mid) - r.mid) > 0.05) return setErr(`${i + 1}번째 계급값 오류`);
      if (Number(row.count) !== r.count || row.count === '' || row.count === undefined) return setErr(`${i + 1}번째 도수 오류`);
      if (Math.abs(Number(row.rel) - r.relFreq) > 0.015 || !row.rel) return setErr(`${i + 1}번째 상대도수 오류(소수 둘째자리)`);
    }
    setErr(''); onComplete(); alert('내 도수분포표 미션 통과! (7점 획득)');
  };
  return (
    <div className="bg-white rounded-2xl border-2 border-amber-400 p-5">
      <span className="text-xs font-extrabold bg-amber-500 text-white px-2 py-0.5 rounded">개인별 필수 제작 (7점)</span>
      <h3 className="font-bold text-base mt-1 mb-2">도수분포표 빈칸 채우기</h3>
      <table className="w-full text-xs text-center border mb-3">
        <thead className="bg-slate-100 font-bold border-b"><tr><th className="py-1.5 border-r">계급</th><th className="py-1.5 border-r">계급값</th><th className="py-1.5 border-r">도수</th><th className="py-1.5">상대도수</th></tr></thead>
        <tbody className="divide-y">
          {freqTable.map((r, i) => (
            <tr key={i}>
              <td className="py-1 border-r">{r.min}~{r.max}</td>
              <td className="p-1 border-r"><input type="number" step="any" className="w-14 border rounded text-center py-0.5" value={inputs[i]?.mid ?? ''} onChange={(e) => setInputs({ ...inputs, [i]: { ...inputs[i], mid: e.target.value } })} /></td>
              <td className="p-1 border-r"><input type="number" className="w-12 border rounded text-center py-0.5" value={inputs[i]?.count ?? ''} onChange={(e) => setInputs({ ...inputs, [i]: { ...inputs[i], count: e.target.value } })} /></td>
              <td className="p-1"><input type="number" step="0.01" placeholder="0.00" className="w-14 border rounded text-center py-0.5" value={inputs[i]?.rel ?? ''} onChange={(e) => setInputs({ ...inputs, [i]: { ...inputs[i], rel: e.target.value } })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {err && <p className="text-xs font-bold text-rose-600 mb-2 text-center">{err}</p>}
      <button onClick={check} className="w-full bg-indigo-600 text-white font-bold py-2 rounded-xl text-xs">정답 확인</button>
    </div>
  );
}

function GraphSection({ survey, freqTable, isMember, randomGraphMission, isHistCompleted, isPolyCompleted, onCompleteHist, onCompletePoly }) {
  const [bars, setBars] = useState([]);
  const [poly, setPoly] = useState([]);
  const [err, setErr] = useState('');
  useEffect(() => { setBars(freqTable.map(() => 0)); setPoly(Array(freqTable.length + 2).fill(0)); }, [freqTable.length]);
  if (freqTable.length === 0) return <div className="bg-white rounded-2xl border p-5 text-center text-slate-400 text-sm">데이터 없음</div>;
  const isDone = randomGraphMission === 'hist' ? isHistCompleted : isPolyCompleted;
  if (!isMember || isDone) {
    return (
      <div className="bg-white rounded-2xl border p-5">
        <div className="flex justify-between items-center mb-3">
          <h3 className="font-bold text-base">히스토그램 & 도수분포다각형</h3>
          {isDone && <span className="text-xs bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full font-bold">✓ 내 미션 통과(7점)</span>}
        </div>
        <ChartSvg rows={freqTable} unit={survey.unit} showHist={true} showPoly={true} />
      </div>
    );
  }
  const isHist = randomGraphMission === 'hist';
  const target = isHist ? freqTable.map((r) => r.count) : [0, ...freqTable.map((r) => r.count), 0];
  const curArr = isHist ? bars : poly;
  const setCurArr = isHist ? setBars : setPoly;
  const check = () => {
    for (let i = 0; i < target.length; i++) {
      if (Number(curArr[i]) !== target[i]) return setErr(isHist ? `${freqTable[i].min}~${freqTable[i].max} 막대 높이 오류` : '양 끝점(0) 또는 계급 중앙 점 높이 오류');
    }
    setErr(''); isHist ? onCompleteHist() : onCompletePoly(); alert('내 그래프 랜덤 미션 통과! (7점 획득)');
  };
  return (
    <div className="bg-white rounded-2xl border-2 border-amber-400 p-5">
      <span className="text-xs font-extrabold bg-amber-500 text-white px-2 py-0.5 rounded">개인별 랜덤 제작 (7점)</span>
      <h3 className="font-bold text-base mt-1 mb-2">{isHist ? '히스토그램 막대 높이 맞추기' : '도수분포다각형 꼭짓점 찍기'}</h3>
      <ChartSvg rows={isHist ? freqTable.map((r, i) => ({ ...r, count: bars[i] ?? 0 })) : freqTable} customPolyValues={isHist ? null : poly} maxOverride={Math.max(...freqTable.map((r) => r.count), 4)} unit={survey.unit} showHist={isHist} showPoly={!isHist} />
      <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 my-3">
        {target.map((_, i) => {
          const lbl = isHist ? `${freqTable[i].min}~${freqTable[i].max}` : (i === 0 ? '왼쪽끝' : i === target.length - 1 ? '오른쪽끝' : `${freqTable[i - 1].mid}`);
          return (
            <div key={i} className="bg-slate-50 border rounded p-1.5 text-center text-xs">
              <span className="block font-bold text-slate-600 truncate">{lbl}</span>
              <div className="flex items-center justify-center gap-1.5 mt-1">
                <button type="button" onClick={() => { const n = [...curArr]; n[i] = Math.max(0, (n[i] || 0) - 1); setCurArr(n); }} className="w-5 h-5 bg-white border rounded font-bold">-</button>
                <span className="font-extrabold text-indigo-600">{curArr[i] ?? 0}</span>
                <button type="button" onClick={() => { const n = [...curArr]; n[i] = (n[i] || 0) + 1; setCurArr(n); }} className="w-5 h-5 bg-white border rounded font-bold">+</button>
              </div>
            </div>
          );
        })}
      </div>
      {err && <p className="text-xs font-bold text-rose-600 mb-2 text-center">{err}</p>}
      <button onClick={check} className="w-full bg-indigo-600 text-white font-bold py-2 rounded-xl text-xs">정답 확인</button>
    </div>
  );
}

function IndividualTab({ survey, classSurveys, submissionsMap, currentUser, currentPhase, stats, freqTable }) {
  const [insight, setInsight] = useState('');
  const [ans, setAns] = useState(['', '', '', '', '']);
  const [submitting, setSubmitting] = useState(false);

  const mySid = normId(currentUser.studentId);
  const myCls = survey.className || currentUser.className;
  const members = survey.memberList || [];
  const mySubmission = getStudentSubmission(survey, mySid, submissionsMap, myCls);

  const seed = Number(mySid) || 1;
  const others = useMemo(() => classSurveys.filter((s) => s.id !== survey.id && (s.entries || []).length >= 3), [classSurveys, survey.id]);
  const otherSurvey = others.length > 0 ? others[seed % others.length] : null;
  const otherTable = useMemo(() => (otherSurvey ? buildFreqTable(otherSurvey) : []), [otherSurvey]);
  const otherMode = seed % 3;

  if (!stats || freqTable.length === 0) return <div className="bg-white rounded-2xl border p-10 text-center text-slate-500 text-sm">자료 수집 및 계급 확정 후 응시 가능합니다.</div>;

  const maxRow = freqTable.reduce((b, r) => (r.count > b.count ? r : b), freqTable[0]);
  const minRow = freqTable.reduce((b, r) => (r.count < b.count ? r : b), freqTable[0]);
  const tRow = freqTable[seed % freqTable.length];

  const q1 = seed % 3 === 0 ? { q: `Q1. [우리 모둠] 전체 자료(${stats.n}개)의 평균은? (소수 첫째자리)`, a: stats.mean }
    : seed % 3 === 1 ? { q: `Q1. [우리 모둠] 전체 자료(${stats.n}개)의 중앙값은?`, a: stats.median }
    : { q: `Q1. [우리 모둠] 최댓값과 최솟값의 차이(범위)는?`, a: stats.range };

  const q2 = Math.floor(seed / 3) % 2 === 0 ? { q: `Q2. [우리 모둠] [${tRow.min}~${tRow.max}] 계급의 계급값은?`, a: tRow.mid }
    : { q: `Q2. [우리 모둠] 도수가 가장 큰 계급의 도수(명)는?`, a: maxRow.count };

  const q3 = Math.floor(seed / 7) % 3 === 0 ? { q: `Q3. [우리 모둠] 도수가 가장 큰 계급의 상대도수는? (소수 둘째자리)`, a: maxRow.relFreq }
    : Math.floor(seed / 7) % 3 === 1 ? { q: `Q3. [우리 모둠] 도수가 가장 작은 계급의 상대도수는? (소수 둘째자리)`, a: minRow.relFreq }
    : { q: `Q3. [우리 모둠] [${tRow.min}~${tRow.max}] 계급의 상대도수는? (소수 둘째자리)`, a: tRow.relFreq };

  let q4 = { q: `Q4. [추가] 우리 모둠 도수분포표의 계급 크기는?`, a: freqTable[0].max - freqTable[0].min };
  let q5 = { q: `Q5. [추가] 우리 모둠 도수분포표의 총 계급 개수는?`, a: freqTable.length };

  if (otherSurvey && otherTable.length > 0) {
    const oTotalN = (otherSurvey.entries || []).length;
    const oMax = otherTable.reduce((b, r) => (r.count > b.count ? r : b), otherTable[0]);
    const splitIdx = Math.max(1, Math.min(otherTable.length - 1, Math.floor(otherTable.length / 2)));
    const cutoff = otherTable[splitIdx].min;

    const countAbove = otherTable.filter((r) => r.min >= cutoff).reduce((acc, r) => acc + r.count, 0);
    const countBelow = otherTable.filter((r) => r.max <= cutoff).reduce((acc, r) => acc + r.count, 0);
    const pctAbove = Number(((countAbove / oTotalN) * 100).toFixed(1));
    const pctBelow = Number(((countBelow / oTotalN) * 100).toFixed(1));

    q4 = seed % 2 === 0
      ? { q: `Q4. [상대 모둠: ${otherSurvey.groupName}] 조사 대상 중 '${cutoff}${otherSurvey.unit} 이상'인 학생은 모두 몇 명인가요?`, a: countAbove }
      : { q: `Q4. [상대 모둠: ${otherSurvey.groupName}] 조사 대상 중 '${cutoff}${otherSurvey.unit} 미만'인 학생은 모두 몇 명인가요?`, a: countBelow };

    const q5Variant = Math.floor(seed / 2) % 3;
    if (q5Variant === 0) {
      q5 = { q: `Q5. [상대 모둠: ${otherSurvey.groupName}] 전체 인원 중 '${cutoff}${otherSurvey.unit} 이상'인 학생은 전체의 몇 %인가요? (소수 첫째 자리 반올림)`, a: pctAbove };
    } else if (q5Variant === 1) {
      q5 = { q: `Q5. [상대 모둠: ${otherSurvey.groupName}] 전체 인원 중 '${cutoff}${otherSurvey.unit} 미만'인 학생은 전체의 몇 %인가요? (소수 첫째 자리 반올림)`, a: pctBelow };
    } else {
      q5 = { q: `Q5. [상대 모둠: ${otherSurvey.groupName}] 도수가 가장 큰 계급(${oMax.min}~${oMax.max})의 '상대도수'는 얼마인가요? (소수 둘째 자리 반올림)`, a: oMax.relFreq };
    }
  }

  const questions = [q1, q2, q3, q4, q5];

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting || mySubmission) return;
    if (!insight.trim()) return;
    setSubmitting(true);
    try {
      let quizScore = 0;
      const details = questions.map((item, idx) => {
        const userVal = Number(ans[idx]);
        const tol = Number.isInteger(item.a) ? 0.05 : 0.15;
        const isCorrect = Math.abs(userVal - Number(item.a)) <= tol;
        if (isCorrect) quizScore += 8;
        return {
          q: item.q,
          userAnswer: ans[idx].trim(),
          correctAnswer: item.a,
          isCorrect
        };
      });

      const payload = {
        className: myCls,
        surveyId: survey.id,
        groupName: survey.groupName,
        studentId: mySid,
        studentName: currentUser.studentName.trim(),
        personalInsight: insight.trim(),
        quizScore,
        answers: ans.map((v) => v.trim()),
        details,
        submittedAt: new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }),
        createdAt: Date.now()
      };

      const docId = `${myCls}_${mySid}`;
      await setDoc(doc(db, 'submissions', docId), payload);

      try {
        await updateDoc(doc(db, 'surveys', survey.id), {
          [`memberSubmissions.${mySid}`]: payload
        });
      } catch {}

      alert(`${currentUser.studentName} 학생의 답안이 안전하게 저장되었습니다!`);
    } catch (err) {
      console.error('제출 저장 오류:', err);
      alert(`제출 저장 중 오류가 발생했습니다: ${err.message}\n다시 한 번 제출하기를 눌러주세요.`);
    } finally {
      setSubmitting(false);
    }
  };

  const submittedCount = members.filter((m) => !!getStudentSubmission(survey, normId(m.studentId), submissionsMap, myCls)).length;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-2 bg-white rounded-2xl border p-6">
        <h3 className="font-bold text-lg mb-1">개인별 수행평가 제출 (5문항 · 점수 비공개)</h3>
        <p className="text-xs text-slate-500 mb-4">우리 모둠 3문항 + 상대 모둠 자료 해석(누적 도수·비율) 2문항입니다. 제출 후 점수는 공개되지 않습니다.</p>

        {currentPhase === 1 ? (
          <div className="bg-amber-50 text-amber-900 p-6 rounded-xl text-center text-sm font-bold">2차시(정리·평가 단계) 전환 후 응시할 수 있습니다.</div>
        ) : mySubmission ? (
          <div className="bg-emerald-50 border-2 border-emerald-300 rounded-2xl p-6 text-center space-y-2">
            <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
            <h4 className="text-lg font-extrabold text-emerald-900">
              {mySid} {currentUser.studentName} 학생 제출 완료!
            </h4>
            <p className="text-xs text-emerald-800">
              제출 시각: <strong>{mySubmission.submittedAt}</strong> · 답안이 독립 서버에 안전하게 저장되었습니다.
            </p>
            <div className="bg-white border border-emerald-200 rounded-xl p-3.5 text-left text-xs text-slate-700 mt-3">
              <p className="font-bold text-slate-500 mb-1">내가 제출한 소감:</p>
              <p className="whitespace-pre-wrap">{mySubmission.personalInsight}</p>
            </div>
            <p className="text-[11px] text-slate-500 pt-2">※ 재응시가 필요한 경우 선생님께 말씀해 주세요.</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-4 space-y-2.5">
              <h4 className="font-bold text-sm text-indigo-900">1부. 우리 모둠({survey.groupName}) 분석 (3문항)</h4>
              {questions.slice(0, 3).map((item, idx) => (
                <div key={idx}>
                  <label className="block text-xs font-semibold mb-1">{item.q}</label>
                  <input type="number" step="any" required value={ans[idx]} onChange={(e) => { const n = [...ans]; n[idx] = e.target.value; setAns(n); }} className="w-full bg-white border rounded-lg px-3 py-1.5 text-sm" />
                </div>
              ))}
            </div>
            <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-4 space-y-2.5">
              <h4 className="font-bold text-sm text-emerald-900">2부. 상대 모둠({otherSurvey ? `${otherSurvey.groupName}: ${otherSurvey.topic}` : '추가'}) 자료 해석 (2문항)</h4>
              {otherSurvey && otherTable.length > 0 && (
                <div className="bg-white border rounded-xl p-3">
                  {otherMode === 0 && (
                    <table className="w-full text-xs text-center border">
                      <thead className="bg-slate-100 font-bold border-b"><tr><th className="py-1 border-r">계급({otherSurvey.unit})</th><th className="py-1 border-r">계급값</th><th className="py-1">도수(명)</th></tr></thead>
                      <tbody className="divide-y">{otherTable.map((r, i) => <tr key={i}><td className="py-1 border-r">{r.min} ~ {r.max}</td><td className="py-1 border-r">{r.mid}</td><td className="py-1 font-bold">{r.count}</td></tr>)}</tbody>
                    </table>
                  )}
                  {otherMode === 1 && <ChartSvg rows={otherTable} unit={otherSurvey.unit} showHist={true} showPoly={false} />}
                  {otherMode === 2 && <ChartSvg rows={otherTable} unit={otherSurvey.unit} showHist={false} showPoly={true} />}
                </div>
              )}
              {questions.slice(3, 5).map((item, idx) => (
                <div key={idx + 3}>
                  <label className="block text-xs font-semibold mb-1">{item.q}</label>
                  <input type="number" step="any" required value={ans[idx + 3]} onChange={(e) => { const n = [...ans]; n[idx + 3] = e.target.value; setAns(n); }} className="w-full bg-white border rounded-lg px-3 py-1.5 text-sm" />
                </div>
              ))}
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">개인 소감 및 발견한 통계적 사실 1가지 *</label>
              <textarea rows={3} required value={insight} onChange={(e) => setInsight(e.target.value)} className="w-full border rounded-lg p-3 text-sm" />
            </div>
            <button type="submit" disabled={submitting} className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-400 text-white font-bold py-3 rounded-xl text-sm">
              {submitting ? '안전하게 저장 중...' : '개인별 평가 제출하기'}
            </button>
          </form>
        )}
      </div>

      <div className="bg-white rounded-2xl border p-5">
        <h4 className="font-bold text-base mb-3">모둠원 제출 현황 ({submittedCount}/{members.length}명)</h4>
        <div className="space-y-2">
          {members.map((m) => {
            const mSid = normId(m.studentId);
            const sub = getStudentSubmission(survey, mSid, submissionsMap, myCls);
            return (
              <div key={mSid} className="border rounded-xl p-3 bg-slate-50 flex justify-between items-center text-xs">
                <div><strong className="block">{mSid} {m.studentName}</strong><span className="text-slate-400">{sub ? `${sub.submittedAt} 제출 완료` : '미제출'}</span></div>
                <span className={`px-2 py-0.5 rounded-full font-bold ${sub ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>{sub ? '✓ 제출됨' : '대기'}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function TeacherDashboard({ teacherClass, setTeacherClass, surveys, allSurveys, submissionsMap, currentPhase, classSettings }) {
  const classes = ['1반', '2반', '3반', '4반', '5반', '6반'];
  const [moveTargets, setMoveTargets] = useState({});
  const [unitEdits, setUnitEdits] = useState({});
  const [inspectStudentId, setInspectStudentId] = useState(null);

  const handleSetPhase = (phase) => setDoc(doc(db, 'classSettings', teacherClass), { phase }, { merge: true });

  const handleStudentRubric = (s, studentId, val) => {
    const sid = normId(studentId);
    if (!s) return alert('먼저 학생을 모둠에 배정한 뒤 루브릭 점수를 입력하세요.');
    updateDoc(doc(db, 'surveys', s.id), {
      [`memberRubrics.${sid}`]: Number(val)
    });
  };

  const handleResetSubmission = async (s, studentId, studentName) => {
    const sid = normId(studentId);
    if (!window.confirm(`[${sid} ${studentName}] 학생의 개인평가 제출 기록을 초기화하여 다시 풀 수 있게 할까요?`)) return;
    try {
      await deleteDoc(doc(db, 'submissions', `${teacherClass}_${sid}`));
    } catch {}
    if (s) {
      await updateDoc(doc(db, 'surveys', s.id), {
        [`memberSubmissions.${sid}`]: deleteField(),
        individualSubmissions: (s.individualSubmissions || []).filter((item) => normId(item.studentId) !== sid)
      });
    }
  };

  const handleUpdateUnit = async (s) => {
    const nextUnit = (unitEdits[s.id] ?? s.unit).trim().replace(/[()0-9]/g, '');
    if (!nextUnit) return alert('순수 단위를 입력하세요 (예: 분)');
    await updateDoc(doc(db, 'surveys', s.id), { unit: nextUnit });
    alert(`[${s.groupName}] 단위가 (${nextUnit})로 수정되었습니다.`);
  };

  const handleKick = async (s, stu) => {
    const sid = normId(stu.studentId);
    if (!window.confirm(`[${stu.studentName}] 학생을 [${s.groupName}]에서 제외할까요?`)) return;
    await updateDoc(doc(db, 'surveys', s.id), {
      memberList: (s.memberList || []).filter((m) => normId(m.studentId) !== sid)
    });
  };

  // 배정 후 새로고침해도 풀리지 않도록 모든 모둠에서 중복 제거 후 깨끗하게 덮어쓰기
  const handleAssignOrMove = async (fromS, stu) => {
    const sid = normId(stu.studentId);
    const sname = String(stu.studentName || '').trim();
    const destId = moveTargets[sid];
    const destS = surveys.find((s) => s.id === destId);
    if (!destS || (fromS && destS.id === fromS.id)) return alert('배정할 대상 모둠을 선택하세요.');

    const destMembers = (destS.memberList || []).filter((m) => normId(m.studentId) !== sid);
    if (destMembers.length >= MAX_GROUP_MEMBERS) return alert(`대상 모둠 정원(${MAX_GROUP_MEMBERS}명)이 가득 찼습니다.`);

    // 해당 반의 다른 모든 모둠에서 혹시 남아 있을 수 있는 동일 학번 제거
    for (const s of surveys) {
      if (s.id !== destS.id && (s.memberList || []).some((m) => normId(m.studentId) === sid)) {
        await updateDoc(doc(db, 'surveys', s.id), {
          memberList: (s.memberList || []).filter((m) => normId(m.studentId) !== sid)
        });
      }
    }

    await updateDoc(doc(db, 'surveys', destS.id), {
      memberList: [...destMembers, { studentId: sid, studentName: sname, role: '모둠원' }]
    });
    setMoveTargets({ ...moveTargets, [sid]: '' });
    alert(`[${sid} ${sname}] 학생이 [${destS.groupName}]에 배정되었습니다.`);
  };

  const handleResetAccount = async (studentId, studentName) => {
    const sid = normId(studentId);
    if (!window.confirm(`[${sid} ${studentName}] 계정을 초기화할까요? 학생 화면이 강제 로그아웃됩니다.`)) return;
    for (const s of surveys) {
      await updateDoc(doc(db, 'surveys', s.id), {
        memberList: (s.memberList || []).filter((m) => normId(m.studentId) !== sid),
        entries: (s.entries || []).filter((e) => normId(e.studentId) !== sid)
      });
    }
    const prev = classSettings[teacherClass]?.resetStudents || [];
    if (!prev.map(normId).includes(sid)) {
      await setDoc(doc(db, 'classSettings', teacherClass), { resetStudents: [...prev, sid] }, { merge: true });
    }
  };

  const allStudents = useMemo(() => {
    const map = new Map();
    const ensure = (rawId, rawName = '') => {
      const id = normId(rawId);
      const name = String(rawName || '').trim();
      if (!id) return;
      if (!map.has(id)) map.set(id, { studentId: id, studentName: name || '이름미상', group: null, activitySurvey: null, role: '미소속' });
      else if (name && map.get(id).studentName === '이름미상') map.get(id).studentName = name;
    };

    surveys.forEach((s) => {
      (s.memberList || []).forEach((m) => {
        const sid = normId(m.studentId);
        ensure(sid, m.studentName);
        if (sid && map.has(sid)) {
          map.get(sid).group = s;
          map.get(sid).activitySurvey = s;
          map.get(sid).role = m.role || '모둠원';
        }
      });
      (s.entries || []).forEach((e) => ensure(e.studentId, e.studentName));
      Object.keys(s.memberMissions || {}).forEach((rawId) => {
        const id = normId(rawId);
        ensure(id);
        if (id && map.has(id) && !map.get(id).activitySurvey) map.get(id).activitySurvey = s;
      });
      Object.keys(s.memberInterpretations || {}).forEach((rawId) => {
        const id = normId(rawId);
        ensure(id);
        if (id && map.has(id) && !map.get(id).activitySurvey) map.get(id).activitySurvey = s;
      });
      Object.keys(s.memberSubmissions || {}).forEach((rawId) => {
        const id = normId(rawId);
        ensure(id, s.memberSubmissions[rawId]?.studentName);
        if (id && map.has(id) && !map.get(id).activitySurvey) map.get(id).activitySurvey = s;
      });
      (s.individualSubmissions || []).forEach((sub) => {
        const id = normId(sub.studentId);
        ensure(id, sub.studentName);
        if (id && map.has(id) && !map.get(id).activitySurvey) map.get(id).activitySurvey = s;
      });
    });

    Object.values(submissionsMap).forEach((sub) => {
      if (sub.className === teacherClass && sub.studentId) {
        const id = normId(sub.studentId);
        ensure(id, sub.studentName);
        if (id && map.has(id) && !map.get(id).activitySurvey && sub.surveyId) {
          const matchedS = surveys.find((s) => s.id === sub.surveyId);
          if (matchedS) map.get(id).activitySurvey = matchedS;
        }
      }
    });

    return Array.from(map.values()).sort((a, b) => a.studentId.localeCompare(b.studentId));
  }, [surveys, submissionsMap, teacherClass]);

  const scoreRows = useMemo(() => {
    return allStudents.map((stu) => {
      const targetS = stu.group || stu.activitySurvey;
      const rk = targetS?.randomGraphMission || 'hist';
      const st = targetS ? getStudentMission(targetS, stu.studentId) : { stem: false, table: false, hist: false, poly: false };
      const missionTotal = (st.stem ? 6 : 0) + (st.table ? 7 : 0) + (st[rk] ? 7 : 0);

      const personalReportText = targetS ? getStudentInterpretation(targetS, stu.studentId) : '';
      const analysisScore = targetS ? getStudentRubric(targetS, stu.studentId) : 0;
      const sub = getStudentSubmission(targetS, stu.studentId, submissionsMap, teacherClass);
      const quizScore = sub ? Number(sub.quizScore) : 0;

      const participatedList = [];
      surveys.forEach((item) => {
        const found = (item.entries || []).find((e) => normId(e.studentId) === stu.studentId);
        if (found) {
          participatedList.push({ groupName: item.groupName, topic: item.topic, value: found.value, unit: item.unit });
        }
      });

      const totalAns = participatedList.length;
      const openLeft = surveys.filter((item) => {
        const ents = item.entries || [];
        return !ents.some((e) => normId(e.studentId) === stu.studentId) && !(item.isLocked || ents.length >= MAX_SURVEY_RESPONSES || currentPhase === 2);
      }).length;
      const partScore = totalAns >= 6 || openLeft === 0 ? 20 : Math.round((totalAns / 6) * 20);
      const total100 = missionTotal + analysisScore + quizScore + partScore;

      return {
        survey: targetS,
        isUnassigned: !stu.group,
        className: teacherClass,
        studentId: stu.studentId,
        studentName: stu.studentName,
        groupName: stu.group ? stu.group.groupName : (targetS ? `미소속(튕김 · ${targetS.groupName} 흔적)` : '미소속(튕김)'),
        topic: targetS ? targetS.topic : '-',
        submitted: sub ? '제출' : '미제출',
        submission: sub,
        missionStatus: st,
        randomKey: rk,
        missionTotal,
        analysisScore,
        personalReportText,
        quizScore,
        participatedList,
        totalAns,
        partScore,
        total100,
        converted30: Number(((total100 / 100) * 30).toFixed(1)),
        insight: sub?.personalInsight || ''
      };
    });
  }, [allStudents, surveys, submissionsMap, currentPhase, teacherClass]);

  const downloadCsv = () => {
    const headers = ['반', '학번', '이름', '소속모둠', '조사주제', '개인평가제출', '줄기와잎(6)', '도수분포표(7)', '그래프랜덤(7)', '직접제작합계(20)', '개인해석루브릭(20)', '개인맞춤퀴즈(40)', '설문참여횟수', '설문참여점수(20)', '최종총점(100)', '30점환산', 'Q1답안', 'Q2답안', 'Q3답안', 'Q4답안', 'Q5답안', '개인해석결과서본문', '개인소감'];
    const lines = [headers.join(','), ...scoreRows.map((r) => {
      const aList = r.submission?.answers || ['', '', '', '', ''];
      return [
        r.className, r.studentId, r.studentName, `"${r.groupName}"`, `"${r.topic.replace(/"/g, '""')}"`, r.submitted,
        r.missionStatus.stem ? 6 : 0, r.missionStatus.table ? 7 : 0, r.missionStatus[r.randomKey] ? 7 : 0,
        r.missionTotal, r.analysisScore, r.quizScore, r.totalAns, r.partScore, r.total100, r.converted30,
        `"${aList[0] ?? ''}"`, `"${aList[1] ?? ''}"`, `"${aList[2] ?? ''}"`, `"${aList[3] ?? ''}"`, `"${aList[4] ?? ''}"`,
        `"${r.personalReportText.replace(/"/g, '""')}"`, `"${r.insight.replace(/"/g, '""')}"`
      ].join(',');
    })];
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `문수중_통계수행평가_${teacherClass}.csv`; a.click();
  };

  return (
    <div className="space-y-6">
      <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <div>
            <h2 className="text-lg font-bold">교사 관리자 및 성적 산출 ({teacherClass})</h2>
            <p className="text-xs text-slate-600">배점: 개인직접제작(20) + 개인해석루브릭(20) + 개인퀴즈(40) + 설문참여(20) = 100점</p>
          </div>
          <button onClick={downloadCsv} className="bg-emerald-600 text-white font-bold px-4 py-2 rounded-xl text-sm flex items-center gap-1"><Download className="w-4 h-4" /> 엑셀(CSV) 다운로드</button>
        </div>
        <div className="flex flex-wrap justify-between items-center gap-2 pt-3 border-t border-amber-200">
          <div className="flex gap-1">{classes.map((c) => <button key={c} onClick={() => setTeacherClass(c)} className={`px-3 py-1 rounded text-xs font-bold ${teacherClass === c ? 'bg-slate-900 text-white' : 'bg-white border'}`}>{c} ({allSurveys.filter((s) => s.className === c).length})</button>)}</div>
          <div className="flex gap-1.5 text-xs">
            <button onClick={() => handleSetPhase(1)} className={`px-3 py-1 rounded font-bold ${currentPhase === 1 ? 'bg-indigo-600 text-white' : 'bg-white border'}`}>1차시 (수집)</button>
            <button onClick={() => handleSetPhase(2)} className={`px-3 py-1 rounded font-bold ${currentPhase === 2 ? 'bg-rose-600 text-white' : 'bg-white border'}`}>2차시 (마감·평가)</button>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-2xl border p-5">
        <h3 className="font-bold text-base mb-1">1. 학생 모둠 직접 배정 · 이동 · 계정 초기화 ({allStudents.length}명)</h3>
        <p className="text-xs text-slate-500 mb-3">중간에 튕겨서 <strong>미소속</strong>이 된 학생도 드롭다운에서 모둠을 선택해 <strong>[모둠 배정]</strong>을 누르면 즉시 해당 모둠원으로 영구 배정됩니다.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-center border">
            <thead className="bg-slate-100 font-bold border-b"><tr><th className="py-2 border-r">학번</th><th className="py-2 border-r">이름</th><th className="py-2 border-r">현재 소속</th><th className="py-2 border-r">모둠 배정 / 이동</th><th className="py-2">관리</th></tr></thead>
            <tbody className="divide-y">
              {allStudents.map((stu) => (
                <tr key={stu.studentId} className={!stu.group ? 'bg-rose-50/40' : ''}>
                  <td className="py-1.5 border-r">{stu.studentId}</td>
                  <td className="py-1.5 border-r font-bold">{stu.studentName}</td>
                  <td className="py-1.5 border-r">
                    {stu.group ? (
                      <span className="font-bold text-indigo-700">{stu.group.groupName}</span>
                    ) : (
                      <span className="bg-rose-100 text-rose-800 px-2 py-0.5 rounded font-bold">미소속 (튕김)</span>
                    )}
                  </td>
                  <td className="p-1 border-r">
                    {surveys.length > 0 ? (
                      <div className="flex justify-center gap-1">
                        <select value={moveTargets[stu.studentId] || ''} onChange={(e) => setMoveTargets({ ...moveTargets, [stu.studentId]: e.target.value })} className="border rounded px-1.5 py-0.5 bg-white">
                          <option value="">모둠 선택</option>
                          {surveys.filter((s) => !stu.group || s.id !== stu.group.id).map((s) => (
                            <option key={s.id} value={s.id}>{s.groupName} ({(s.memberList || []).length}/{MAX_GROUP_MEMBERS}명)</option>
                          ))}
                        </select>
                        <button
                          onClick={() => handleAssignOrMove(stu.group, stu)}
                          className={`text-white px-2.5 py-0.5 rounded font-bold inline-flex items-center gap-0.5 ${stu.group ? 'bg-indigo-600' : 'bg-emerald-600'}`}
                        >
                          <ArrowRightLeft className="w-3 h-3" /> {stu.group ? '이동' : '모둠 배정'}
                        </button>
                      </div>
                    ) : '-'}
                  </td>
                  <td className="p-1 flex justify-center gap-1">
                    {stu.group && <button onClick={() => handleKick(stu.group, stu)} className="bg-amber-100 text-amber-900 px-2 py-0.5 rounded font-bold">제외</button>}
                    <button onClick={() => handleResetAccount(stu.studentId, stu.studentName)} className="bg-rose-600 text-white px-2 py-0.5 rounded font-bold inline-flex items-center gap-0.5"><RefreshCw className="w-3 h-3" /> 초기화</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-white rounded-2xl border p-5">
        <h3 className="font-bold text-base mb-3">2. 모둠별 단위 수정</h3>
        <div className="flex flex-wrap gap-3">
          {surveys.map((s) => (
            <div key={s.id} className="border rounded-xl px-3.5 py-2.5 flex items-center gap-2 text-xs bg-slate-50">
              <span className="font-bold text-indigo-700">{s.groupName}</span>
              <span className="text-slate-600">({s.topic})</span>
              <input
                type="text"
                value={unitEdits[s.id] ?? s.unit}
                onChange={(e) => setUnitEdits({ ...unitEdits, [s.id]: e.target.value })}
                className="w-14 border rounded px-1.5 py-0.5 text-center font-bold bg-white"
              />
              <button onClick={() => handleUpdateUnit(s)} className="bg-slate-800 text-white px-2 py-0.5 rounded font-bold">단위 수정</button>
            </div>
          ))}
        </div>
      </div>

      <div className="bg-white rounded-2xl border p-5">
        <h3 className="font-bold text-base mb-3">3. 개인별 자료 해석 결과서 확인 및 루브릭 채점 (20점)</h3>
        <div className="space-y-2.5">
          {scoreRows.map((r) => (
            <div key={r.studentId} className="border rounded-xl p-3.5 flex flex-col lg:flex-row justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-900 text-sm">{r.studentId} {r.studentName}</span>
                  <span className={`text-xs font-bold px-2 py-0.5 rounded ${r.isUnassigned ? 'bg-rose-100 text-rose-800' : 'bg-indigo-50 text-indigo-600'}`}>{r.groupName}</span>
                </div>
                <p className="text-xs text-slate-700 bg-slate-50 border rounded-lg p-2.5 mt-1.5 whitespace-pre-wrap">
                  {r.personalReportText || '미작성'}
                </p>
              </div>
              {r.survey && (
                <select
                  value={r.analysisScore}
                  onChange={(e) => handleStudentRubric(r.survey, r.studentId, e.target.value)}
                  className="border rounded-lg px-3 py-1.5 text-xs font-bold h-fit shrink-0 bg-white"
                >
                  <option value={20}>상 (20점)</option>
                  <option value={16}>중 (16점)</option>
                  <option value={12}>하 (12점)</option>
                  <option value={0}>미작성 (0점)</option>
                </select>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="bg-white rounded-2xl border p-5">
        <h3 className="font-bold text-base mb-1">4. 개인별 최종 성적표 및 전체 활동 과정 상세 조회 ({scoreRows.length}명)</h3>
        <p className="text-xs text-slate-500 mb-3">독립 컬렉션(submissions)에 저장된 모든 평가 점수가 실시간 합산됩니다. <strong>[전체 과정 보기]</strong>를 누르면 줄기와 잎~개인평가까지 전 과정을 확인할 수 있습니다.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-center border">
            <thead className="bg-slate-100 font-bold border-b">
              <tr>
                <th className="py-2 border-r">학번</th>
                <th className="py-2 border-r">이름</th>
                <th className="py-2 border-r">모둠</th>
                <th className="py-2 border-r">평가제출</th>
                <th className="py-2 border-r">미션(20)</th>
                <th className="py-2 border-r">해석(20)</th>
                <th className="py-2 border-r">퀴즈(40)</th>
                <th className="py-2 border-r">설문(20)</th>
                <th className="py-2 border-r bg-indigo-50">총점(100)</th>
                <th className="py-2 border-r bg-emerald-50">30점환산</th>
                <th className="py-2">전체 과정 · 관리</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {scoreRows.map((r) => {
                const isInspecting = inspectStudentId === r.studentId;
                return (
                  <React.Fragment key={r.studentId}>
                    <tr className={r.isUnassigned ? 'bg-rose-50/40' : ''}>
                      <td className="py-1.5 border-r">{r.studentId}</td>
                      <td className="py-1.5 border-r font-bold">{r.studentName}</td>
                      <td className="py-1.5 border-r">
                        <span className={r.isUnassigned ? 'text-rose-700 font-bold' : ''}>{r.groupName}</span>
                      </td>
                      <td className="py-1.5 border-r">
                        <span className={`px-1.5 py-0.5 rounded font-bold ${r.submission ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'}`}>
                          {r.submitted}
                        </span>
                      </td>
                      <td className="py-1.5 border-r">{r.missionTotal}</td>
                      <td className="py-1.5 border-r">{r.analysisScore}</td>
                      <td className="py-1.5 border-r font-bold">{r.quizScore}</td>
                      <td className="py-1.5 border-r">{r.partScore}</td>
                      <td className="py-1.5 border-r font-extrabold text-indigo-700 bg-indigo-50/40">{r.total100}</td>
                      <td className="py-1.5 border-r font-extrabold text-emerald-700 bg-emerald-50/40">{r.converted30}</td>
                      <td className="p-1 flex justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => setInspectStudentId(isInspecting ? null : r.studentId)}
                          className="bg-indigo-600 hover:bg-indigo-700 text-white px-2.5 py-0.5 rounded font-bold inline-flex items-center gap-0.5"
                        >
                          <Eye className="w-3 h-3" /> {isInspecting ? '닫기' : '전체 과정 보기'}
                        </button>
                        {r.submission && (
                          <button
                            type="button"
                            onClick={() => handleResetSubmission(r.survey, r.studentId, r.studentName)}
                            title="개인평가 제출 초기화 (재응시 허용)"
                            className="bg-slate-200 hover:bg-rose-100 text-slate-700 hover:text-rose-700 px-1.5 py-0.5 rounded font-bold inline-flex items-center gap-0.5"
                          >
                            <RotateCcw className="w-3 h-3" /> 재응시
                          </button>
                        )}
                      </td>
                    </tr>

                    {isInspecting && (
                      <tr className="bg-indigo-50/40">
                        <td colSpan={11} className="p-4 text-left">
                          <div className="bg-white border-2 border-indigo-200 rounded-2xl p-5 space-y-4">
                            <div className="flex flex-wrap justify-between items-center border-b pb-2.5 gap-2">
                              <div>
                                <span className="font-extrabold text-base text-indigo-950">
                                  📋 [{r.studentId} {r.studentName}] 전체 수행평가 활동 이력
                                </span>
                                <span className="ml-2 text-xs font-bold text-slate-500">
                                  소속: {r.groupName} · 총점 {r.total100}점 (30점 환산: {r.converted30}점)
                                </span>
                              </div>
                              <button onClick={() => setInspectStudentId(null)} className="text-xs font-bold text-slate-500 bg-slate-100 px-2.5 py-1 rounded">닫기 ✕</button>
                            </div>

                            <div className="bg-slate-50 border rounded-xl p-3.5 text-xs">
                              <p className="font-extrabold text-slate-800 mb-1.5">
                                ① 설문 참여 이력 ({r.totalAns}회 참여 · {r.partScore}/20점)
                              </p>
                              {r.participatedList.length > 0 ? (
                                <div className="flex flex-wrap gap-1.5">
                                  {r.participatedList.map((p, i) => (
                                    <span key={i} className="bg-white border border-slate-300 px-2.5 py-1 rounded-lg">
                                      <strong>{p.groupName}</strong> ({p.topic}): <strong className="text-indigo-700">{p.value}{p.unit}</strong>
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <p className="text-slate-400">설문 참여 기록 없음</p>
                              )}
                            </div>

                            <div className="bg-slate-50 border rounded-xl p-3.5 text-xs">
                              <p className="font-extrabold text-slate-800 mb-1.5">
                                ② 통계 표현 3종 직접 제작 ({r.missionTotal}/20점)
                              </p>
                              <div className="flex flex-wrap gap-2">
                                <span className={`px-2.5 py-1 rounded-lg font-bold border ${r.missionStatus.stem ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-white border-slate-200 text-slate-400'}`}>
                                  1. 줄기와 잎 그림: {r.missionStatus.stem ? '✓ 통과 (6점)' : '미완료 (0점)'}
                                </span>
                                <span className={`px-2.5 py-1 rounded-lg font-bold border ${r.missionStatus.table ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-white border-slate-200 text-slate-400'}`}>
                                  2. 도수분포표·상대도수: {r.missionStatus.table ? '✓ 통과 (7점)' : '미완료 (0점)'}
                                </span>
                                <span className={`px-2.5 py-1 rounded-lg font-bold border ${r.missionStatus[r.randomKey] ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-white border-slate-200 text-slate-400'}`}>
                                  3. {r.randomKey === 'poly' ? '도수분포다각형(랜덤)' : '히스토그램(랜덤)'}: {r.missionStatus[r.randomKey] ? '✓ 통과 (7점)' : '미완료 (0점)'}
                                </span>
                              </div>
                            </div>

                            <div className="bg-slate-50 border rounded-xl p-3.5 text-xs">
                              <p className="font-extrabold text-slate-800 mb-1.5">
                                ③ 개인 자료 해석 결과서 (루브릭 {r.analysisScore}/20점)
                              </p>
                              <div className="bg-white border rounded-lg p-3 whitespace-pre-wrap text-slate-700 leading-relaxed">
                                {r.personalReportText || '아직 작성된 개인 자료 해석 결과서가 없습니다.'}
                              </div>
                            </div>

                            <div className="bg-slate-50 border rounded-xl p-3.5 text-xs space-y-2.5">
                              <p className="font-extrabold text-slate-800">
                                ④ 개인별 맞춤형 5문항 평가 ({r.submission ? `${r.submission.submittedAt} 제출 · ${r.quizScore}/40점` : '미제출 · 0/40점'})
                              </p>
                              {r.submission ? (
                                <>
                                  {r.submission.details ? (
                                    <div className="space-y-1.5">
                                      {r.submission.details.map((d, idx) => (
                                        <div key={idx} className={`p-2.5 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${d.isCorrect ? 'bg-emerald-50/70 border-emerald-200' : 'bg-rose-50/70 border-rose-200'}`}>
                                          <span className="font-semibold text-slate-800">{d.q}</span>
                                          <div className="flex items-center gap-3 shrink-0">
                                            <span>학생 답안: <strong className="text-slate-900">{d.userAnswer}</strong></span>
                                            <span>정답: <strong className="text-indigo-700">{d.correctAnswer}</strong></span>
                                            <span className={`px-2 py-0.5 rounded font-extrabold ${d.isCorrect ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'}`}>
                                              {d.isCorrect ? 'O (+8점)' : 'X (0점)'}
                                            </span>
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  ) : (
                                    <p className="text-slate-500">이전 버전 제출 기록 (점수: {r.quizScore}점)</p>
                                  )}
                                  <div className="bg-white border rounded-lg p-3">
                                    <span className="font-bold text-slate-600 block mb-1">💡 학생이 제출한 통계적 사실 및 소감:</span>
                                    <p className="whitespace-pre-wrap text-slate-800">{r.submission.personalInsight}</p>
                                  </div>
                                </>
                              ) : (
                                <p className="text-slate-400">아직 5번 개인평가를 제출하지 않았습니다.</p>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function Badge({ label, done }) {
  return <span className={`px-2 py-0.5 rounded font-bold ${done ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{label} {done ? '✓' : '미완료'}</span>;
}

function TabBtn({ active, onClick, icon, label }) {
  return <button onClick={onClick} className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold ${active ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-white'}`}>{icon}{label}</button>;
}

function StatBox({ label, value }) {
  return <div className="bg-slate-50 border rounded-xl p-2.5 text-center"><p className="text-[11px] text-slate-500">{label}</p><p className="font-bold text-sm">{value}</p></div>;
}

function ChartSvg({ rows, unit, showHist, showPoly, maxOverride, customPolyValues }) {
  if (!rows || rows.length === 0) return <div className="py-12 text-center text-slate-400 text-xs">데이터 없음</div>;
  const maxC = Math.max(...rows.map((r) => r.count), maxOverride || 1, 1);
  const yMax = maxC + 1;
  const W = 440, H = 230, pL = 38, pR = 20, pT = 20, pB = 38;
  const plotW = W - pL - pR, plotH = H - pT - pB;
  const slotW = plotW / (rows.length + 2);
  const getY = (v) => pT + plotH - (v / yMax) * plotH;
  const polyVals = customPolyValues || [0, ...rows.map((r) => r.count), 0];
  const pts = polyVals.map((v, i) => ({ x: pL + slotW * (i + 0.5), y: getY(v) }));

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto border rounded-xl bg-white">
      {Array.from({ length: yMax + 1 }).map((_, v) => (
        <g key={v}>
          <line x1={pL} y1={getY(v)} x2={W - pR} y2={getY(v)} stroke={v % 2 === 0 ? '#cbd5e1' : '#f1f5f9'} />
          <text x={pL - 6} y={getY(v) + 3} textAnchor="end" fontSize="9" fill="#64748b">{v}</text>
        </g>
      ))}
      {showHist && rows.map((r, i) => <rect key={i} x={pL + slotW * (i + 1)} y={getY(r.count)} width={slotW} height={pT + plotH - getY(r.count)} fill="rgba(99,102,241,0.28)" stroke="#4f46e5" strokeWidth="1.5" />)}
      {showPoly && <><polyline fill="none" stroke="#e11d48" strokeWidth="2.5" points={pts.map((p) => `${p.x},${p.y}`).join(' ')} />{pts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="3" fill="#e11d48" />)}</>}
      <line x1={pL} y1={pT} x2={pL} y2={pT + plotH} stroke="#334155" strokeWidth="1.5" />
      <line x1={pL} y1={pT + plotH} x2={W - pR} y2={pT + plotH} stroke="#334155" strokeWidth="1.5" />
      {rows.map((r, i) => <text key={i} x={pL + slotW * (i + 1)} y={pT + plotH + 14} textAnchor="middle" fontSize="9">{r.min}</text>)}
      <text x={pL + slotW * (rows.length + 1)} y={pT + plotH + 14} textAnchor="middle" fontSize="9">{rows[rows.length - 1].max}</text>
      <text x={pL - 6} y={12} textAnchor="end" fontSize="9" fontWeight="bold">(명)</text>
      <text x={W - 6} y={pT + plotH + 26} textAnchor="end" fontSize="9" fontWeight="bold">({unit})</text>
    </svg>
  );
}
