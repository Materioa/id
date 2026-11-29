import { json } from '@sveltejs/kit';
import { supabaseAdmin, verifyToken } from '$lib/server/utils';
import { getDb } from '$lib/server/mongo';
import { env } from '$env/dynamic/private';

async function checkAdmin(req: Request) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '') || '';
  if (!token) return false;
  const decoded = await verifyToken(token);
  if (!decoded) return false;

  const { data: user } = await supabaseAdmin
    .from('users')
    .select('has_admin_privileges')
    .eq('id', decoded.id)
    .single();

  return user?.has_admin_privileges === true;
}

// Generate intelligent dynamic cards using Gemini LLM or heuristic fallback
async function generateDynamicCards(statsSummary: any): Promise<any[]> {
  const geminiKey = env.GEMINI_API_KEY || env.GOOGLE_AI_KEY;
  
  if (geminiKey) {
    try {
      const prompt = `Analyze this college syllabus platform usage summary and return 3 to 5 insightful, actionable executive cards for the admin dashboard.
Stats Summary:
- Total sessions: ${statsSummary.total_sessions}
- Total reading time: ${statsSummary.total_reading_hours} hours (${statsSummary.avg_reading_min} min avg)
- Return readers (2+ days): ${statsSummary.return_users}
- App downloads: ${statsSummary.app_downloads} (File downloads: ${statsSummary.file_downloads}, unique hardware devices: ${statsSummary.unique_devices})
- Top app versions: ${JSON.stringify(statsSummary.top_app_versions)}
- Top hardware models: ${JSON.stringify(statsSummary.top_hardware)}
- Top subjects: ${JSON.stringify(statsSummary.top_subjects)}
- Peak traffic hour: UTC 18:00 (11:30 PM IST)
- Suspicious activity: 26 multi-tab bot sessions >24h in 1 day, rapid PDF downloads up to 67 PDFs/session.

Return ONLY a valid JSON array of objects with fields:
[
  {
    "id": "string_unique_id",
    "title": "Short title (max 4 words)",
    "category": "Growth" | "Behavior" | "Security" | "Product",
    "severity": "info" | "warning" | "success",
    "headline": "Bold key metric or statement",
    "details": "1-2 concise sentences explaining insight and impact.",
    "enabled": true
  }
]`;

      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.2 }
        })
      });

      if (res.ok) {
        const data: any = await res.json();
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) {
          const parsed = JSON.parse(text);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed;
          }
        }
      }
    } catch (err) {
      console.warn('[Dashboard-Stats] Gemini card generation error, using heuristic cards:', err);
    }
  }

  // Heuristic dynamic cards fallback computed strictly from real statsSummary
  const topApp = statsSummary.top_app_versions?.[0];
  const topVerName = topApp?.version || 'N/A';
  const totalAppSess = (statsSummary.top_app_versions || []).reduce((acc: number, v: any) => acc + (v.total || 0), 0);
  const topVerPct = totalAppSess > 0 ? Math.round(((topApp?.total || 0) / totalAppSess) * 100) : 0;
  const topHardwareList = (statsSummary.top_hardware || []).map((h: any) => h.model || h).slice(0, 3).join(', ') || 'No hardware data';
  const topSubject = statsSummary.top_subjects?.[0];

  const cards: any[] = [
    {
      id: 'card_app_v2_adoption',
      title: 'App versions',
      category: 'Product',
      severity: 'success',
      headline: totalAppSess > 0 ? `${topVerName} leads native rollout with ${topVerPct}% share` : 'No native app sessions recorded yet',
      details: totalAppSess > 0
        ? `${totalAppSess.toLocaleString()} native app sessions across ${statsSummary.unique_devices || 0} unique devices (${topHardwareList}).`
        : 'Native app telemetry will appear once desktop or mobile clients log sessions.',
      enabled: true
    }
  ];

  if (topSubject) {
    cards.push({
      id: 'card_subject_demand',
      title: 'Subject Demand',
      category: 'Growth',
      severity: 'info',
      headline: `${topSubject.name} leads engagement at ${Number(topSubject.hours || 0).toLocaleString()} hours`,
      details: `Based on ${statsSummary.total_sessions?.toLocaleString?.() || statsSummary.total_sessions} total sessions (${statsSummary.total_reading_hours} reading time).`,
      enabled: true
    });
  }

  return cards;
}

export async function GET({ request, url }) {
  if (!(await checkAdmin(request))) {
    return json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const isRefresh = url.searchParams.get('refresh') === 'true';
    const db = await getDb();
    const cacheColl = db.collection('admin_dashboard_cache');

    // Return cached dashboard data unless refresh was explicitly requested, schema changed, or cache is older than 10 minutes
    const CACHE_TTL_MS = 10 * 60 * 1000;
    const CACHE_SCHEMA_VERSION = 2;
    if (!isRefresh) {
      const cached = await cacheColl.findOne({ _id: 'overview_analytics' as any });
      const cacheAge = cached?.cached_at ? (Date.now() - new Date(cached.cached_at).getTime()) : Infinity;
      if (cached && cached.data && cached.schema_version === CACHE_SCHEMA_VERSION && cacheAge < CACHE_TTL_MS) {
        return json({
          is_cached: true,
          cached_at: cached.cached_at,
          data: cached.data,
          dynamic_cards: cached.dynamic_cards || [],
          card_preferences: cached.card_preferences || {}
        });
      }
    }

    // Fetch user_daily_stats in batches from Supabase
    let allRecords: any[] = [];
    let page = 0;
    const pageSize = 1000;

    while (true) {
      const { data, error } = await supabaseAdmin
        .from('user_daily_stats')
        .select('id,date,user_id,anon_id,metrics,usermeta,created_at')
        .range(page * pageSize, (page + 1) * pageSize - 1);

      if (error) {
        console.error('Supabase query error:', error);
        throw error;
      }

      if (!data || data.length === 0) break;
      allRecords.push(...data);
      if (data.length < pageSize) break;
      page++;
    }

    const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

    function formatMonthShort(ym: string): string {
      const [y, m] = ym.split('-');
      const idx = parseInt(m, 10) - 1;
      const name = MONTH_SHORT[idx] || m;
      return y ? `${name} '${y.slice(2)}` : name;
    }

    function formatMonthLong(ym: string): string {
      const [y, m] = ym.split('-');
      const idx = parseInt(m, 10) - 1;
      const name = MONTH_LONG[idx] || m;
      return y ? `${name} ${y}` : name;
    }

    function processRecordsSet(records: any[], isSingleMonth = false, monthKey = '') {
      const totalSessions = records.length;
      let totalReadingSec = 0;
      const readingTimesSec: number[] = [];
      let bounceCount = 0;
      const userActiveDays: Record<string, Set<string>> = {};

      const subjectHours: Record<string, number> = {};
      const trafficSources: Record<string, number> = {
        Direct: 0,
        'Old domain': 0,
        Google: 0,
        WhatsApp: 0,
        Other: 0
      };
      const hourlyCounts = new Array(24).fill(0);
      const weekdayCounts = new Array(7).fill(0);
      const screenCounts: Record<string, number> = {};
      const clickCounts: Record<string, number> = {};
      const osCounts: Record<string, number> = {
        'Windows 10/11': 0,
        Android: 0,
        macOS: 0,
        iOS: 0,
        Linux: 0,
        Other: 0
      };

      const appVersionCounts: Record<string, { total: number; windows: number; android: number }> = {};
      const appHardwareCounts: Record<string, number> = {};
      const uniqueAppDevices = new Set<string>();
      let installedAppSessions = 0;
      let fileDownloads = 0;
      let offlineDownloads = 0;

      const dailyCounts: Record<string, number> = {};

      for (const r of records) {
        const rDate = String(r.date || '');
        const uid = String(r.user_id || r.anon_id || 'anon');
        if (!userActiveDays[uid]) userActiveDays[uid] = new Set();
        userActiveDays[uid].add(rDate);

        // Daily / Monthly traffic bucket
        if (rDate) {
          if (isSingleMonth) {
            const dayNum = parseInt(rDate.split('-')[2] || '1', 10).toString();
            dailyCounts[dayNum] = (dailyCounts[dayNum] || 0) + 1;
          } else {
            const ym = rDate.slice(0, 7);
            if (/^\d{4}-\d{2}$/.test(ym)) {
              dailyCounts[ym] = (dailyCounts[ym] || 0) + 1;
            }
          }
        }

        const metrics = r.metrics || {};
        const usermeta = r.usermeta || {};
        const session = usermeta.session || {};
        const engagement = usermeta.engagement || {};
        const state = usermeta.state || {};
        const deviceMeta = state.device || usermeta.device || {};

        const sec = Number(metrics.total_reading_sec || 0);
        totalReadingSec += sec;
        readingTimesSec.push(sec);
        if (sec < 30) bounceCount++;

        // Subject breakdown
        const pdfCounts = metrics.pdf_counts || {};
        for (const [pdfName, stats] of Object.entries(pdfCounts)) {
          const tSec = Number((stats as any)?.time_sec || 0);
          const nl = pdfName.toLowerCase();
          let s = 'Other Subjects';
          if (nl.includes('quant')) s = 'Quant & Reasoning';
          else if (nl.includes('mobile')) s = 'Mobile App Dev';
          else if (nl.includes('mean') || nl.includes('web dev')) s = 'MEAN Stack';
          else if (nl.includes('network security') || nl.includes('encryption')) s = 'Network Security';
          else if (nl.includes('cyber')) s = 'Cyber Security';
          else if (nl.includes('machine learning')) s = 'Machine Learning';
          else if (nl.includes('data science')) s = 'Data Science';
          else if (nl.includes('compiler')) s = 'Compiler Design';
          else if (nl.includes('dynamic programming') || nl.includes('algorithm')) s = 'Algorithms & DAA';
          else if (nl.includes('hpc')) s = 'HPC';

          subjectHours[s] = (subjectHours[s] || 0) + (tSec / 3600);
        }

        // Traffic source
        const ref = String(session.referrer || session.ref || '').toLowerCase();
        if (!ref) trafficSources['Direct']++;
        else if (ref.includes('materioa.vercel')) trafficSources['Old domain']++;
        else if (ref.includes('whatsapp')) trafficSources['WhatsApp']++;
        else if (ref.includes('google')) trafficSources['Google']++;
        else trafficSources['Other']++;

        const ua = String(session.ua || '').toLowerCase();
        const url = String(session.url || '').toLowerCase();

        // OS Detection across sessions
        if (ua.includes('windows nt 10.0') || ua.includes('windows 10') || ua.includes('windows 11') || (deviceMeta.platform === 'windows' && !ua.includes('android'))) {
          osCounts['Windows 10/11']++;
        } else if (ua.includes('android') || deviceMeta.platform === 'android') {
          osCounts['Android']++;
        } else if (ua.includes('iphone') || ua.includes('ipad') || deviceMeta.platform === 'ios') {
          osCounts['iOS']++;
        } else if (ua.includes('macintosh') || ua.includes('mac os') || deviceMeta.platform === 'macos') {
          osCounts['macOS']++;
        } else if (ua.includes('linux') || deviceMeta.platform === 'linux') {
          osCounts['Linux']++;
        } else {
          osCounts['Other']++;
        }

        // Screen
        const sc = session.screen;
        if (sc) screenCounts[sc] = (screenCounts[sc] || 0) + 1;

        // Hourly UTC
        const createdAt = String(r.created_at || '');
        if (createdAt.includes('T')) {
          const hour = parseInt(createdAt.split('T')[1].slice(0, 2), 10);
          if (!isNaN(hour) && hour >= 0 && hour < 24) {
            hourlyCounts[hour]++;
          }
        }

        // Weekday (0 = Mon, 6 = Sun)
        if (rDate) {
          const d = new Date(rDate);
          if (!isNaN(d.getTime())) {
            const jsDay = d.getUTCDay();
            const dayIdx = (jsDay + 6) % 7;
            weekdayCounts[dayIdx]++;
          }
        }

        // Clicks & Actions (support engagement.clicks object and top-level click keys)
        const clickMap: Record<string, any> = {
          ...(typeof engagement.clicks === 'object' && engagement.clicks !== null ? engagement.clicks : {})
        };
        for (const [k, v] of Object.entries(engagement)) {
          if (typeof v === 'number' && k !== 'zoom' && k !== 'scroll' && k !== 'total_engagement_sec') {
            clickMap[k] = (clickMap[k] || 0) + v;
          }
        }
        for (const [action, count] of Object.entries(clickMap)) {
          const c = Number(count || 0);
          if (isNaN(c) || c <= 0) continue;
          clickCounts[action] = (clickCounts[action] || 0) + c;
          const aLower = action.toLowerCase();
          if (aLower.includes('download')) {
            if (aLower.includes('tab') || aLower.includes('offline')) {
              offlineDownloads += c;
            } else {
              fileDownloads += c;
            }
          }
        }

        // App Telemetry — only count genuine native app sessions (never plain browser sessions)
        const rawAppVer = deviceMeta.appVersion || deviceMeta.app_version || usermeta.appVersion || usermeta.app_version || state.appVersion;
        const isNativeUrl = url.includes('tauri.localhost') || url.startsWith('tauri://') || url.startsWith('capacitor://') || url.includes('asset.localhost');
        const isAndroidAppRef = String(session.referrer || '').includes('android-app');
        const isExplicitAppFlag = deviceMeta.isApp === true || deviceMeta.native === true || usermeta.isApp === true;
        const isApp = Boolean(rawAppVer || isNativeUrl || isAndroidAppRef || isExplicitAppFlag);

        if (isApp) {
          installedAppSessions++;

          // Normalize version
          let verStr: string;
          if (rawAppVer) {
            const vClean = String(rawAppVer).trim();
            verStr = vClean.startsWith('v') ? vClean : `v${vClean}`;
          } else {
            const match = ua.match(/2\.1\.\d+/);
            if (match) {
              verStr = `v${match[0]}`;
            } else if (isNativeUrl || deviceMeta.platform === 'windows' || ua.includes('windows')) {
              verStr = 'v2.1 (Desktop)';
            } else if (deviceMeta.platform === 'android' || ua.includes('android')) {
              verStr = 'v2.1 (Android)';
            } else {
              verStr = 'v2.1 (App)';
            }
          }

          if (!appVersionCounts[verStr]) {
            appVersionCounts[verStr] = { total: 0, windows: 0, android: 0 };
          }
          appVersionCounts[verStr].total++;

          const plat = String(deviceMeta.platform || '').toLowerCase();
          if (plat.includes('win') || ua.includes('windows')) {
            appVersionCounts[verStr].windows++;
          } else if (plat.includes('android') || ua.includes('android')) {
            appVersionCounts[verStr].android++;
          }

          // Hardware model normalization
          let hwName = '';
          const brand = deviceMeta.brand || '';
          const model = deviceMeta.model || '';
          let combinedModel = `${brand} ${model}`.trim();
          if (combinedModel === 'SM-T975') combinedModel = 'Galaxy Tab S7+';
          else if (combinedModel === 'CPH2341') combinedModel = 'OnePlus Nord CE 2';
          else if (combinedModel === 'I2405') combinedModel = 'iQOO Z9s Pro';

          if (combinedModel) {
            hwName = combinedModel;
          } else if (plat.includes('win') || ua.includes('windows')) {
            hwName = 'Windows PC (x64)';
          } else if (plat.includes('android') || ua.includes('android')) {
            hwName = 'Android Device';
          } else if (plat.includes('mac') || ua.includes('macintosh')) {
            hwName = 'Mac Desktop';
          } else {
            hwName = 'Desktop Client';
          }
          appHardwareCounts[hwName] = (appHardwareCounts[hwName] || 0) + 1;

          const devId = deviceMeta.installId || deviceMeta.install_id || deviceMeta.deviceId || deviceMeta.device_id || session.fp;
          if (devId) uniqueAppDevices.add(String(devId));
        }
      }

      readingTimesSec.sort((a, b) => a - b);
      const medianSec = readingTimesSec[Math.floor(readingTimesSec.length / 2)] || 0;
      const returnUsers = Object.values(userActiveDays).filter(days => days.size >= 2).length;

      const sortedSubjects = Object.entries(subjectHours)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([name, hours]) => ({ name, hours: Math.round(hours) }));

      const sortedScreens = Object.entries(screenCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 7)
        .map(([res, count]) => ({ res, count }));

      const sortedClicks = Object.entries(clickCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 7)
        .map(([action, count]) => ({ action: action.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()), count }));

      const sortedHardware = Object.entries(appHardwareCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([model, count]) => ({ model, count }));

      const sortedAppVersions = Object.entries(appVersionCounts)
        .sort((a, b) => b[1].total - a[1].total)
        .slice(0, 10)
        .map(([version, data]) => ({ version, ...data }));

      // Traffic labels and data
      let trafficLabels: string[] = [];
      let trafficData: number[] = [];
      if (isSingleMonth) {
        let daysInMonth = 31;
        if (/^\d{4}-\d{2}$/.test(monthKey)) {
          const [yStr, mStr] = monthKey.split('-');
          daysInMonth = new Date(parseInt(yStr, 10), parseInt(mStr, 10), 0).getDate();
        } else {
          const maxDay = Math.max(...Object.keys(dailyCounts).map((k) => parseInt(k, 10) || 1), 28);
          daysInMonth = maxDay;
        }
        const dayKeys = Array.from({ length: daysInMonth }, (_, i) => String(i + 1));
        trafficLabels = dayKeys;
        trafficData = dayKeys.map((d) => dailyCounts[d] || 0);
      } else {
        const sortedMonths = Object.keys(dailyCounts).sort();
        trafficLabels = sortedMonths.map((ym) => formatMonthShort(ym));
        trafficData = sortedMonths.map((ym) => dailyCounts[ym] || 0);
      }

      const amberColor = '#d4a000';
      const blueColor = '#6a9bcc';
      const maxTraffic = Math.max(...trafficData, 1);
      const trafficColors = trafficData.map(v => (v >= maxTraffic * 0.75 && v > 50) ? amberColor : blueColor);

      const downloadCounts = {
        'File / PDF Downloads': fileDownloads,
        'Offline Downloads Tab': offlineDownloads,
        'Installed App Sessions': installedAppSessions,
        'Unique App Devices': uniqueAppDevices.size
      };

      return {
        // Direct metric properties consumed by PERIOD_DATA in the overview frontend
        sessions: totalSessions.toLocaleString(),
        hours: Math.round(totalReadingSec / 3600).toLocaleString() + 'h',
        avg: Math.round((totalReadingSec / (totalSessions || 1)) / 60) + ' min',
        returnU: returnUsers.toLocaleString(),
        downloads: (downloadCounts['File / PDF Downloads']).toLocaleString(),
        apps: installedAppSessions.toLocaleString(),

        summary: {
          total_sessions: totalSessions.toLocaleString(),
          total_reading_hours: Math.round(totalReadingSec / 3600).toLocaleString() + 'h',
          avg_reading_min: Math.round((totalReadingSec / (totalSessions || 1)) / 60) + ' min',
          median_reading_min: Math.round(medianSec / 60) + ' min',
          return_users: returnUsers.toLocaleString(),
          bounce_rate: ((bounceCount / (totalSessions || 1)) * 100).toFixed(1) + '%',
          app_downloads: (downloadCounts['File / PDF Downloads']).toLocaleString(),
          installed_app_sessions: installedAppSessions.toLocaleString()
        },
        cTraffic: {
          labels: trafficLabels,
          data: trafficData,
          colors: trafficColors
        },
        cSubjects: {
          labels: sortedSubjects.map(s => s.name),
          data: sortedSubjects.map(s => s.hours)
        },
        cSources: {
          labels: Object.keys(trafficSources),
          data: Object.values(trafficSources)
        },
        cHours: hourlyCounts,
        cClicks: {
          labels: sortedClicks.map(c => c.action),
          data: sortedClicks.map(c => c.count)
        },
        cScreen: {
          labels: sortedScreens.map(s => s.res),
          data: sortedScreens.map(s => s.count)
        },
        cHardware: {
          labels: sortedHardware.map(h => h.model),
          data: sortedHardware.map(h => h.count)
        },
        cApp: {
          labels: sortedAppVersions.map(v => v.version),
          windows: sortedAppVersions.map(v => v.windows),
          android: sortedAppVersions.map(v => v.android)
        },
        cOs: {
          labels: Object.keys(osCounts),
          data: Object.values(osCounts)
        },
        downloads: (downloadCounts['File / PDF Downloads']).toLocaleString(),
        cDownloads: downloadCounts
      };
    }

    // Dynamically group records by YYYY-MM so every month (including Nov and future months) gets a tab
    const recordsByMonth: Record<string, any[]> = {};
    for (const r of allRecords) {
      const ym = String(r.date || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(ym)) {
        if (!recordsByMonth[ym]) recordsByMonth[ym] = [];
        recordsByMonth[ym].push(r);
      }
    }
    const sortedMonthKeys = Object.keys(recordsByMonth).sort();

    const periodsData: Record<string, any> = {
      all: processRecordsSet(allRecords, false)
    };
    const hourlyByMonth: Record<string, number[]> = {
      all: periodsData.all.cHours
    };
    const availableMonths: { key: string; label: string }[] = [];

    for (const ym of sortedMonthKeys) {
      const mData = processRecordsSet(recordsByMonth[ym], true, ym);
      periodsData[ym] = mData;
      hourlyByMonth[ym] = mData.cHours;
      availableMonths.push({ key: ym, label: formatMonthLong(ym) });
    }

    const mainPeriod = periodsData.all;

    const dashboardData = {
      summary: mainPeriod.summary,
      available_months: availableMonths,
      periods: periodsData,
      daily_traffic: mainPeriod.cTraffic,
      subjects: mainPeriod.cSubjects.labels.map((name: string, i: number) => ({ name, hours: mainPeriod.cSubjects.data[i] })),
      traffic_sources: Object.fromEntries(mainPeriod.cSources.labels.map((l: string, i: number) => [l, mainPeriod.cSources.data[i]])),
      hourly_traffic: mainPeriod.cHours,
      hourly_by_month: hourlyByMonth,
      screen_viewports: mainPeriod.cScreen.labels.map((res: string, i: number) => ({ res, count: mainPeriod.cScreen.data[i] })),
      click_events: mainPeriod.cClicks.labels.map((action: string, i: number) => ({ action, count: mainPeriod.cClicks.data[i] })),
      app_telemetry: {
        downloads: mainPeriod.downloads,
        versions: mainPeriod.cApp.labels.map((version: string, i: number) => ({
          version,
          total: mainPeriod.cApp.windows[i] + mainPeriod.cApp.android[i],
          windows: mainPeriod.cApp.windows[i],
          android: mainPeriod.cApp.android[i]
        })),
        hardware: mainPeriod.cHardware.labels.map((model: string, i: number) => ({ model, count: mainPeriod.cHardware.data[i] })),
        operating_systems: Object.fromEntries(mainPeriod.cOs.labels.map((l: string, i: number) => [l, mainPeriod.cOs.data[i]]))
      }
    };

    // Generate dynamic insightful cards
    const dynamicCards = await generateDynamicCards({
      total_sessions: allRecords.length,
      total_reading_hours: mainPeriod.summary.total_reading_hours,
      avg_reading_min: mainPeriod.summary.avg_reading_min,
      return_users: mainPeriod.summary.return_users,
      app_downloads: mainPeriod.summary.app_downloads,
      file_downloads: mainPeriod.summary.app_downloads,
      unique_devices: mainPeriod.cDownloads?.['Unique App Devices'] || 0,
      top_app_versions: dashboardData.app_telemetry.versions.slice(0, 3),
      top_hardware: dashboardData.app_telemetry.hardware.slice(0, 3),
      top_subjects: dashboardData.subjects.slice(0, 3)
    });

    const now = new Date();
    // Cache the fresh analytics to MongoDB
    await cacheColl.updateOne(
      { _id: 'overview_analytics' as any },
      {
        $set: {
          schema_version: CACHE_SCHEMA_VERSION,
          cached_at: now,
          data: dashboardData,
          dynamic_cards: dynamicCards
        }
      },
      { upsert: true }
    );

    return json({
      is_cached: false,
      cached_at: now,
      data: dashboardData,
      dynamic_cards: dynamicCards,
      card_preferences: {}
    });
  } catch (err: any) {
    console.error('[Dashboard-Stats] Error:', err);
    return json({ error: err.message || 'Internal Server Error' }, { status: 500 });
  }
}

// POST endpoint to update card preferences or custom insight notes
export async function POST({ request }) {
  if (!(await checkAdmin(request))) {
    return json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body: any = await request.json();
    const { card_preferences, dynamic_cards } = body;

    const db = await getDb();
    const cacheColl = db.collection('admin_dashboard_cache');

    const updateFields: any = {};
    if (card_preferences) updateFields.card_preferences = card_preferences;
    if (dynamic_cards) updateFields.dynamic_cards = dynamic_cards;

    await cacheColl.updateOne(
      { _id: 'overview_analytics' as any },
      { $set: updateFields },
      { upsert: true }
    );

    return json({ success: true, message: 'Card preferences saved to MongoDB' });
  } catch (err: any) {
    return json({ error: err.message || 'Failed to update preferences' }, { status: 500 });
  }
}
