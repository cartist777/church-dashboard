// api/dashboard.js (Vercel Serverless Function)
export default async function handler(req, res) {
  // CORS 허용
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const NOTION_API_KEY = process.env.NOTION_API_KEY;
  const PEOPLE_DB_ID = '4414c123-f4ed-8030-a78c-eef70f469a04';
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
    const [peoplePages, attendancePages, offeringPages] = await Promise.all([
      queryNotionDb(PEOPLE_DB_ID),
      queryNotionDb(ATTENDANCE_DB_ID),
      queryNotionDb(OFFERING_DB_ID),
    ]);

    // 1. 인원 명단 가공 ('상태'와 '학년' 수식 결과 읽기, '졸업' 제외)
    const members = peoplePages.map((page) => {
      const p = page.properties || {};
      const status = p['상태']?.formula?.string || '재학';
      const grade = p['학년']?.formula?.string || '';
      const entryYear = p['입학년도']?.number ?? 0;

      return {
        id: page.id,
        name: p['이름']?.title?.[0]?.plain_text || '',
        type: p['구분']?.select?.name || '학생',
        grade,
        className: p['반']?.select?.name || '미배정',
        gender: p['성별']?.select?.name || '',
        role: p['직분']?.rich_text?.[0]?.plain_text || '',
        memo: p['비고']?.rich_text?.[0]?.plain_text || '',
        status,
        entryYear,
      };
    }).filter((m) => m.name && !m.status.includes('졸업'));

    // 2. 출석 기록 가공
    const attendance = attendancePages.map((page) => {
      const p = page.properties || {};
      return {
        name: p['이름']?.title?.[0]?.plain_text || '',
        status: p['상태']?.select?.name || '출석',
        type: p['유형']?.select?.name || '',
        scheduleName: p['일정명']?.rich_text?.[0]?.plain_text || '',
      };
    }).filter((a) => a.name && (a.status === '출석' || !a.status));

    // 3. 헌금 내역 가공
    const offerings = offeringPages.map((page) => {
      const p = page.properties || {};
      return {
        scheduleName: p['이름']?.title?.[0]?.plain_text || '',
        date: p['날짜']?.date?.start || '',
        amount: p['헌금']?.number ?? 0,
        memo: p['비고']?.rich_text?.[0]?.plain_text || '',
      };
    }).filter((o) => o.scheduleName);

    return res.status(200).json({ members, attendance, offerings });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
