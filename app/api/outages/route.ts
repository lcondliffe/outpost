import { NextRequest, NextResponse } from 'next/server';
import db from '@/src/storage/database';
import { parseRange, parseLimit } from '@/src/api-params';

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const range = parseRange(searchParams);
  if (range.error !== undefined) {
    return NextResponse.json({ error: range.error }, { status: 400 });
  }
  const { start, end } = range;
  const status = searchParams.get('status');
  const parsedLimit = parseLimit(searchParams, { fallback: null, max: 500 });
  if (parsedLimit.error !== undefined) {
    return NextResponse.json({ error: parsedLimit.error }, { status: 400 });
  }
  const { limit } = parsedLimit;

  try {
    let outages = db.getOutages(start, end);

    // Parse affected_services JSON
    outages = outages.map((o: any) => ({
      ...o,
      affected_services: JSON.parse(o.affected_services || '[]'),
    }));

    if (status === 'active') {
      outages = outages.filter((o: any) => o.end_time === null);
    } else if (status === 'resolved') {
      outages = outages.filter((o: any) => o.end_time !== null);
    }

    if (limit) {
      outages = outages.slice(0, limit);
    }

    return NextResponse.json(outages);
  } catch (error) {
    console.error('Error fetching outages:', error);
    return NextResponse.json({ error: 'Failed to fetch outages' }, { status: 500 });
  }
}
