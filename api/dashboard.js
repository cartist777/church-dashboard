// api/dashboard.js (Vercel Serverless Function)
export default async function handler(req, res) {
  // CORS 허용
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const NOTION_API_KEY = process.env.NOTION_API_KEY;
  const PEOPLE_DB_ID = '4414c123-f4ed-8030-a78c-eef70f469a04';
  const CLASS_ASSIGN_DB_ID = '4464c123-f4ed-8065-80af-dfe04c34e9be'; // 연도별 반 배정 DB
  const ATTENDANCE_DB_ID = '4414c123-f4ed-8042-905c-d7a1a0c1e892';
  const OFFERING_DB_ID = '4434c123-f4ed-802f-b161-e5739563da31';

  if (!NOTION_API_KEY) {
    return res.status(500).json({ error: 'NOTION_API_KEY 환경 변수가 설정되지 않았습니다.' });
  }

  const headers = {
    'Authorization': `Bearer ${NOTION_API_KEY}`,
    'Notion-Version': '2022-06-28',
    'Content-Type': 'application/json',
  };

  // next_cursor 페이지네이션: 100행이 넘어도 끝까지 모두 조회
  async function queryNotionDb(dbId) {
    let results = [];
    let cursor = undefined;

    while (true) {
      const body = { page_size: 100 };
      if (cursor) body.start_cursor = cursor;

      const response = await fetch(`https://api.notion.com/v1/databases/${dbId}/query`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const errText = await response.text();
        throw new Error(`DB 조회 실패 (${response.status}): ${errText}`);
      }
      const data = await response.json();
      results = results.concat(data.results || []);

      if (!data.has_more || !data.next_cursor) break;
      cursor = data.next_cursor;
    }
    return results;
  }

  try {
    const currentYear = String(new Date().getFullYear());

    const [peoplePages, classAssignPages, attendancePages, offeringPages] = await Promise.all([
      queryNotionDb(PEOPLE_DB_ID),
      queryNotionDb(CLASS_ASSIGN_DB_ID),
      queryNotionDb(ATTENDANCE_DB_ID),
      queryNotionDb(OFFERING_DB_ID),
    ]);

    // 1. 전체 연도별 반 배정 맵 생성 (연도 -> 이름 -> { grade, className, memo })
    const classAssignByYear = {};
    classAssignPages.forEach((page) => {
      const p = page.properties || {};
      const name = p['이름']?.title?.[0]?.plain_text || '';
      const year = String(p['연도']?.number ?? '');
      const grade = p['학년']?.select?.name || '';
      const className = p['반']?.select?.name || '';
      const memo = p['비고']?.rich_text?.[0]?.plain_text || '';

      if (name && year) {
        if (!classAssignByYear[year]) classAssignByYear[year] = {};
        classAssignByYear[year][name] = { grade, className, memo };
      }
    });

    // 올해 기본값 매핑용
    const currentYearAssignMap = classAssignByYear[currentYear] || {};

    // 2. 인원 명단 가공 ('상태'와 '학년' 수식 + 올해 반 배정 기본 결합)
    const members = peoplePages.map((page) => {
      const p = page.properties || {};
      const name = p['이름']?.title?.[0]?.plain_text || '';
      const type = p['구분']?.select?.name || '학생';
      const status = p['상태']?.formula?.string || '재학';
      const formulaGrade = p['학년']?.formula?.string || '';
      const fallbackClass = p['반']?.select?.name || '미배정';
      const entryYear = p['입학년도']?.number ?? 0;

      const assign = currentYearAssignMap[name];
      const grade = type === '교사'
        ? (assign?.grade || '')
        : (formulaGrade || assign?.grade || '');
      const className = (assign?.className && assign.className.length > 0)
        ? assign.className
        : fallbackClass;

      return {
        id: page.id,
        name,
        type,
        grade,
        className,
        gender: p['성별']?.select?.name || '',
        role: p['직분']?.rich_text?.[0]?.plain_text || '',
        memo: p['비고']?.rich_text?.[0]?.plain_text || '',
        status,
        entryYear,
      };
    }).filter((m) => m.name && !m.status.includes('졸업'));

    // 3. 출석 기록 가공
    const attendance = attendancePages.map((page) => {
      const p = page.properties || {};
      return {
        name: p['이름']?.title?.[0]?.plain_text || '',
        status: p['상태']?.select?.name || '출석',
        type: p['유형']?.select?.name || '',
        scheduleName: p['일정명']?.rich_text?.[0]?.plain_text || '',
      };
    }).filter((a) => a.name && (a.status === '출석' || !a.status));

    // 4. 헌금 내역 가공
    const offerings = offeringPages.map((page) => {
      const p = page.properties || {};
      return {
        scheduleName: p['이름']?.title?.[0]?.plain_text || '',
        date: p['날짜']?.date?.start || '',
        amount: p['헌금']?.number ?? 0,
        memo: p['비고']?.rich_text?.[0]?.plain_text || '',
      };
    }).filter((o) => o.scheduleName);

    return res.status(200).json({ members, attendance, offerings, classAssignByYear });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
