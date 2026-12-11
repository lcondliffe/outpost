import { NextRequest, NextResponse } from 'next/server';
import db from '@/src/storage/database';
import { parseLimit } from '@/src/api-params';

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const parsedLimit = parseLimit(searchParams, { fallback: 10, max: 500 });
  if (parsedLimit.error !== undefined) {
    return NextResponse.json({ error: parsedLimit.error }, { status: 400 });
  }
  const { limit } = parsedLimit;

  try {
    const outages = db.getRecentOutages(limit);

    const parsed = outages.map((o: any) => ({
      ...o,
      affected_services: JSON.parse(o.affected_services || '[]'),
    }));

    return NextResponse.json(parsed);
  } catch (error) {
    console.error('Error fetching recent outages:', error);
    return NextResponse.json({ error: 'Failed to fetch recent outages' }, { status: 500 });
  }
}
