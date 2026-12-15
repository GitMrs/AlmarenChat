import { NextResponse } from 'next/server';
import prisma from '@/app/api/_lib/db';
import { getUserIdFromRequest } from '@/app/api/_lib/auth';
import { getOrGenerateTrendingSummary } from '@/lib/trending';
import type { TrendingCategory } from '@/lib/trending/types';

export const runtime = 'nodejs';

async function getModelConfig(userId: string) {
  try {
    return await prisma.user.findUnique({
      where: { id: userId },
      select: { apiBaseUrl: true, apiKey: true, modelName: true },
    });
  } catch {
    // 保持原有的默认模型回退行为
    return null;
  }
}

export async function GET(request: Request) {
  const userId = getUserIdFromRequest(request);
  if (!userId) {
    return NextResponse.json({ success: false, error: '请先登录' }, { status: 401 });
  }
  try {
    const { searchParams } = new URL(request.url);
    const dateParam = searchParams.get('date') || 'today';
    const categoryParam = (searchParams.get('category') as TrendingCategory | 'all') || 'all';
    const forceRefresh = searchParams.get('refresh') === 'true' || searchParams.get('refresh') === '1';

    const result = await getOrGenerateTrendingSummary({
      date: dateParam,
      category: categoryParam,
      forceRefresh,
      ...await getModelConfig(userId),
    });

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (error: any) {
    console.error('[api/trending/summary] GET Error:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to generate summary' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const userId = getUserIdFromRequest(request);
  if (!userId) {
    return NextResponse.json({ success: false, error: '请先登录' }, { status: 401 });
  }
  try {
    const body = await request.json().catch(() => ({}));
    const dateParam = body.date || 'today';
    const categoryParam = (body.category as TrendingCategory | 'all') || 'all';
    const forceRefresh = body.forceRefresh === true;

    const result = await getOrGenerateTrendingSummary({
      date: dateParam,
      category: categoryParam,
      forceRefresh,
      ...await getModelConfig(userId),
    });

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (error: any) {
    console.error('[api/trending/summary] POST Error:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to generate summary' },
      { status: 500 }
    );
  }
}
