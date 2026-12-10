import { NextRequest, NextResponse } from 'next/server';
import db from '@/src/storage/database';
import { parseRange } from '@/src/api-params';

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const range = parseRange(searchParams);
  if (range.error !== undefined) {
    return NextResponse.json({ error: range.error }, { status: 400 });
  }
  const { start, end } = range;

  try {
    const results = db.getSpeedtestResults(start, end);
    return NextResponse.json(results);
  } catch (error) {
    console.error('Error fetching speedtest results:', error);
    return NextResponse.json({ error: 'Failed to fetch speedtest results' }, { status: 500 });
  }
}
