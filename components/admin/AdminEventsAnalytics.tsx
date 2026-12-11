import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { EventAnalyticsItem, DailyEventViewPoint, Page } from '../../types';
import api from '../../services/api';
import Spinner from '../Spinner';
import { includesNormalized, getAvatarFallbackUrl } from '../../utils/stringUtils';
import {
  Eye, Users, Trophy, TrendingUp, Search, RefreshCw,
  Calendar, MapPin, ExternalLink, Download, BarChart3,
  Clock, Lock, Building2, Camera, DollarSign, Filter
} from 'lucide-react';

interface AdminEventsAnalyticsProps {
  onNavigate?: (page: Page) => void;
}

type PeriodOption = 1 | 7 | 30 | 0; // 0 = all time
type SortOption = 'views' | 'unique' | 'revenue' | 'sales' | 'conversion' | 'recent';

const SOURCE_META: Record<string, { label: string; badgeClass: string; barClass: string }> = {
  whatsapp: { label: 'WhatsApp', badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200', barClass: 'bg-emerald-500' },
  instagram: { label: 'Instagram', badgeClass: 'bg-rose-50 text-rose-700 border-rose-200', barClass: 'bg-rose-500' },
  facebook: { label: 'Facebook', badgeClass: 'bg-blue-50 text-blue-700 border-blue-200', barClass: 'bg-blue-600' },
  google: { label: 'Google', badgeClass: 'bg-amber-50 text-amber-800 border-amber-200', barClass: 'bg-amber-500' },
  tiktok: { label: 'TikTok', badgeClass: 'bg-neutral-900 text-white border-neutral-800', barClass: 'bg-neutral-800' },
  twitter: { label: 'X / Twitter', badgeClass: 'bg-sky-50 text-sky-700 border-sky-200', barClass: 'bg-sky-500' },
  direct: { label: 'Direto', badgeClass: 'bg-neutral-100 text-neutral-700 border-neutral-200', barClass: 'bg-neutral-500' },
  other: { label: 'Outros', badgeClass: 'bg-slate-100 text-slate-700 border-slate-200', barClass: 'bg-slate-400' },
  none: { label: 'Sem acessos', badgeClass: 'bg-neutral-50 text-neutral-400 border-neutral-200', barClass: 'bg-neutral-300' },
};

const formatDateTime = (iso?: string | null): string => {
  if (!iso) return 'Sem visitas ainda';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return 'Sem visitas ainda';
  return `${d.toLocaleDateString('pt-BR')} às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
};

const formatEventDate = (iso?: string | null): string => {
  if (!iso) return '—';
  const clean = iso.substring(0, 10).replace(/-/g, '/');
  const d = new Date(clean);
  if (!isNaN(d.getTime())) return d.toLocaleDateString('pt-BR');
  const fallback = new Date(iso);
  return isNaN(fallback.getTime()) ? '—' : fallback.toLocaleDateString('pt-BR');
};

const AdminEventsAnalytics: React.FC<AdminEventsAnalyticsProps> = ({ onNavigate }) => {
  const [events, setEvents] = useState<EventAnalyticsItem[]>([]);
  const [dailyViews, setDailyViews] = useState<DailyEventViewPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [period, setPeriod] = useState<PeriodOption>(30);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedPhotographerId, setSelectedPhotographerId] = useState<string>('all');
  const [sortBy, setSortBy] = useState<SortOption>('views');
  const [onlyWithViews, setOnlyWithViews] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 25;

  const fetchAnalytics = useCallback(async (days: PeriodOption, isManualRefresh = false) => {
    if (isManualRefresh) setRefreshing(true);
    else setLoading(true);
    setErrorMsg(null);

    try {
      const chartDays = days === 1 ? 7 : days === 0 ? 30 : days;
      const [analyticsData, dailyData] = await Promise.all([
        api.getAdminEventsAnalytics(days === 0 ? null : days),
        api.getAdminEventsDailyViews(chartDays),
      ]);
      setEvents(analyticsData);
      setDailyViews(dailyData);
      setCurrentPage(1);
    } catch (err: any) {
      console.error('Failed to fetch event analytics:', err);
      setErrorMsg(err?.message || 'Erro ao carregar dados de audiência dos eventos.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchAnalytics(period);
  }, [period, fetchAnalytics]);

  // Lista única de fotógrafos para o filtro
  const photographerOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string; totalViews: number; eventsCount: number }>();
    events.forEach(ev => {
      if (!ev.photographer_id) return;
      const current = map.get(ev.photographer_id) || {
        id: ev.photographer_id,
        name: ev.photographer_name,
        totalViews: 0,
        eventsCount: 0,
      };
      current.totalViews += ev.total_views;
      current.eventsCount += 1;
      map.set(ev.photographer_id, current);
    });
    return Array.from(map.values()).sort((a, b) => b.totalViews - a.totalViews || a.name.localeCompare(b.name));
  }, [events]);

  // KPIs globais do período
  const summary = useMemo(() => {
    const totalViews = events.reduce((acc, e) => acc + e.total_views, 0);
    const totalUnique = events.reduce((acc, e) => acc + e.unique_visitors, 0);
    const totalSales = events.reduce((acc, e) => acc + e.sales_count, 0);
    const totalRevenue = events.reduce((acc, e) => acc + e.revenue, 0);
    const avgConversion = totalUnique > 0 ? Number(((totalSales / totalUnique) * 100).toFixed(2)) : 0;

    const topEvent = [...events].sort((a, b) => b.total_views - a.total_views || b.revenue - a.revenue)[0] || null;
    const topPhotographer = photographerOptions[0] || null;

    const sourceTotals: Record<string, number> = {};
    events.forEach(ev => {
      Object.entries(ev.sources_breakdown || {}).forEach(([src, cnt]) => {
        sourceTotals[src] = (sourceTotals[src] || 0) + Number(cnt || 0);
      });
    });

    const sortedSources = Object.entries(sourceTotals)
      .filter(([, cnt]) => cnt > 0)
      .sort((a, b) => b[1] - a[1]);

    return {
      totalViews,
      totalUnique,
      totalSales,
      totalRevenue,
      avgConversion,
      topEvent,
      topPhotographer,
      sortedSources,
    };
  }, [events, photographerOptions]);

  // Filtragem e ordenação
  const filteredEvents = useMemo(() => {
    const list = events.filter(ev => {
      if (selectedPhotographerId !== 'all' && ev.photographer_id !== selectedPhotographerId) return false;
      if (onlyWithViews && ev.total_views === 0) return false;
      if (searchTerm.trim()) {
        const match =
          includesNormalized(ev.event_name, searchTerm) ||
          includesNormalized(ev.photographer_name, searchTerm) ||
          includesNormalized(ev.photographer_email, searchTerm) ||
          includesNormalized(ev.category_name, searchTerm) ||
          (ev.location && includesNormalized(ev.location, searchTerm));
        if (!match) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'unique':
          return b.unique_visitors - a.unique_visitors || b.total_views - a.total_views;
        case 'revenue':
          return b.revenue - a.revenue || b.total_views - a.total_views;
        case 'sales':
          return b.sales_count - a.sales_count || b.revenue - a.revenue;
        case 'conversion':
          return b.conversion_rate - a.conversion_rate || b.sales_count - a.sales_count;
        case 'recent':
          return new Date(b.event_date || b.created_at).getTime() - new Date(a.event_date || a.created_at).getTime();
        case 'views':
        default:
          return b.total_views - a.total_views || b.unique_visitors - a.unique_visitors || b.revenue - a.revenue;
      }
    });
  }, [events, selectedPhotographerId, onlyWithViews, searchTerm, sortBy]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, selectedPhotographerId, sortBy, onlyWithViews]);

  const maxViewsInList = useMemo(() => {
    return Math.max(1, ...filteredEvents.map(e => e.total_views));
  }, [filteredEvents]);

  const totalPages = Math.max(1, Math.ceil(filteredEvents.length / itemsPerPage));
  const paginatedEvents = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return filteredEvents.slice(start, start + itemsPerPage);
  }, [filteredEvents, currentPage]);

  const maxDailyViews = useMemo(() => {
    return Math.max(1, ...dailyViews.map(d => d.total_views));
  }, [dailyViews]);

  const handleExportCsv = () => {
    const headers = [
      'Posicao',
      'Evento',
      'Categoria',
      'Data do Evento',
      'Local',
      'Fotografo',
      'Email Fotografo',
      'Visitas Totais',
      'Visitantes Unicos',
      'Origem Principal',
      'Fotos Aprovadas',
      'Vendas',
      'Faturamento (BRL)',
      'Conversao (%)',
      'Ultimo Acesso',
    ];
    const rows = filteredEvents.map((ev, idx) => [
      idx + 1,
      `"${(ev.event_name || '').replace(/"/g, '""')}"`,
      `"${(ev.category_name || '').replace(/"/g, '""')}"`,
      formatEventDate(ev.event_date),
      `"${(ev.location || '').replace(/"/g, '""')}"`,
      `"${(ev.photographer_name || '').replace(/"/g, '""')}"`,
      ev.photographer_email,
      ev.total_views,
      ev.unique_visitors,
      SOURCE_META[ev.top_source]?.label || ev.top_source,
      ev.photos_count,
      ev.sales_count,
      ev.revenue.toFixed(2).replace('.', ','),
      `${ev.conversion_rate.toFixed(2).replace('.', ',')}%`,
      formatDateTime(ev.last_view_at),
    ]);

    const csvContent = '\uFEFF' + [headers.join(';'), ...rows.map(r => r.join(';'))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `fotoclic-audiencia-eventos-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const periodLabels: { value: PeriodOption; label: string }[] = [
    { value: 1, label: 'Hoje (24h)' },
    { value: 7, label: '7 dias' },
    { value: 30, label: '30 dias' },
    { value: 0, label: 'Todo período' },
  ];

  return (
    <div className="space-y-6 pb-16">
      {/* Cabeçalho Executivo */}
      <div className="bg-white p-6 rounded-2xl border border-neutral-100 shadow-sm flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
        <div>
          <div className="flex items-center gap-2.5 mb-1">
            <span className="p-2 bg-primary/10 rounded-xl text-primary">
              <BarChart3 size={22} />
            </span>
            <h1 className="text-2xl font-display font-bold text-neutral-900">
              Eventos & Audiência
            </h1>
          </div>
          <p className="text-sm text-neutral-500">
            Ranking de visitas, visitantes únicos, origem do tráfego e conversão comercial em todos os eventos.
            <span className="text-neutral-400"> (Acessos internos de Admin e do próprio fotógrafo são ignorados automaticamente.)</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
          <div className="inline-flex bg-neutral-100 p-1 rounded-xl">
            {periodLabels.map(opt => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setPeriod(opt.value)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  period === opt.value
                    ? 'bg-white text-neutral-900 shadow-xs'
                    : 'text-neutral-500 hover:text-neutral-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => fetchAnalytics(period, true)}
            disabled={refreshing}
            className="px-3 py-2 rounded-xl text-xs font-bold bg-neutral-100 hover:bg-neutral-200 text-neutral-700 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            title="Atualizar dados"
          >
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
            <span>Atualizar</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredEvents.length === 0}
            className="px-3.5 py-2 rounded-xl text-xs font-bold bg-neutral-900 hover:bg-neutral-800 text-white transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Download size={14} />
            <span>Exportar CSV</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm font-medium">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="bg-white rounded-2xl p-16 border border-neutral-100 shadow-sm flex justify-center">
          <Spinner size="lg" label="Calculando audiência e conversões dos eventos..." />
        </div>
      ) : (
        <>
          {/* 4 Cards KPI Executivos */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {/* KPI 1: Total de Visitas */}
            <div className="bg-white p-5 rounded-2xl border border-neutral-100 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-neutral-400">Visitas nos Eventos</span>
                <span className="p-2 rounded-lg bg-blue-50 text-blue-600"><Eye size={16} /></span>
              </div>
              <div className="text-3xl font-display font-bold text-neutral-900">
                {summary.totalViews.toLocaleString('pt-BR')}
              </div>
              <p className="text-xs text-neutral-500 mt-1 flex items-center gap-1">
                <Users size={12} className="text-neutral-400" />
                <span><strong>{summary.totalUnique.toLocaleString('pt-BR')}</strong> visitantes únicos em {events.length} eventos</span>
              </p>
            </div>

            {/* KPI 2: Evento Campeão */}
            <div className="bg-gradient-to-br from-neutral-900 to-neutral-800 text-white p-5 rounded-2xl shadow-sm relative overflow-hidden">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-300">🏆 Evento #1 em Visitas</span>
                <span className="p-2 rounded-lg bg-amber-500/20 text-amber-300"><Trophy size={16} /></span>
              </div>
              {summary.topEvent && summary.topEvent.total_views > 0 ? (
                <>
                  <div className="text-base font-bold leading-snug line-clamp-1" title={summary.topEvent.event_name}>
                    {summary.topEvent.event_name}
                  </div>
                  <div className="text-xs text-neutral-300 mt-1 flex items-center gap-1.5 truncate">
                    <Camera size={12} className="text-amber-400 shrink-0" />
                    <span className="truncate">{summary.topEvent.photographer_name}</span>
                  </div>
                  <div className="mt-2.5 flex items-center justify-between text-xs pt-2 border-t border-white/10">
                    <span className="font-bold text-emerald-400">
                      {summary.topEvent.total_views.toLocaleString('pt-BR')} visitas
                    </span>
                    <span className="text-neutral-400">
                      {summary.topEvent.unique_visitors} únicos • {summary.topEvent.sales_count} venda(s)
                    </span>
                  </div>
                </>
              ) : (
                <div className="mt-2">
                  <p className="text-sm font-semibold text-neutral-200">Aguardando primeiros acessos</p>
                  <p className="text-xs text-neutral-400 mt-1">
                    O contador está ativo e registrando cada visita real nos eventos.
                  </p>
                </div>
              )}
            </div>

            {/* KPI 3: Fotógrafo com mais tráfego */}
            <div className="bg-white p-5 rounded-2xl border border-neutral-100 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-neutral-400">Fotógrafo + Visitado</span>
                <span className="p-2 rounded-lg bg-amber-50 text-amber-600"><Camera size={16} /></span>
              </div>
              {summary.topPhotographer && summary.topPhotographer.totalViews > 0 ? (
                <>
                  <div className="text-lg font-display font-bold text-neutral-900 truncate" title={summary.topPhotographer.name}>
                    {summary.topPhotographer.name}
                  </div>
                  <p className="text-xs text-neutral-500 mt-1">
                    <strong className="text-neutral-800">{summary.topPhotographer.totalViews.toLocaleString('pt-BR')}</strong> visitas acumuladas em{' '}
                    <strong>{summary.topPhotographer.eventsCount}</strong> evento(s)
                  </p>
                </>
              ) : (
                <>
                  <div className="text-lg font-display font-bold text-neutral-400">—</div>
                  <p className="text-xs text-neutral-400 mt-1">Sem visitas registradas no período</p>
                </>
              )}
            </div>

            {/* KPI 4: Conversão & Receita */}
            <div className="bg-white p-5 rounded-2xl border border-emerald-100 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-emerald-700">Conversão & Receita</span>
                <span className="p-2 rounded-lg bg-emerald-50 text-emerald-600"><TrendingUp size={16} /></span>
              </div>
              <div className="text-2xl font-display font-bold text-emerald-700">
                {summary.totalRevenue.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
              </div>
              <p className="text-xs text-neutral-500 mt-1">
                <strong>{summary.totalSales}</strong> venda(s) • Conversão média:{' '}
                <strong className="text-emerald-700">{summary.avgConversion.toFixed(2).replace('.', ',')}%</strong>
              </p>
            </div>
          </div>

          {/* Gráficos de Evolução Diária + Origem do Tráfego */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Evolução diária */}
            <div className="lg:col-span-2 bg-white p-6 rounded-2xl border border-neutral-100 shadow-sm">
              <div className="flex items-center justify-between mb-5">
                <div>
                  <h2 className="text-base font-display font-bold text-neutral-900">Evolução Diária de Visitas</h2>
                  <p className="text-xs text-neutral-500">Últimos {dailyViews.length} dias de acessos públicos nos eventos</p>
                </div>
                <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-neutral-100 text-neutral-600">
                  Pico: {Math.max(0, ...dailyViews.map(d => d.total_views))} visitas/dia
                </span>
              </div>

              <div className="h-44 flex items-end gap-1.5 sm:gap-2 pt-4">
                {dailyViews.map((day) => {
                  const pct = day.total_views > 0 ? Math.max(8, Math.round((day.total_views / maxDailyViews) * 100)) : 3;
                  const shortDate = day.view_date.slice(5).split('-').reverse().join('/');
                  return (
                    <div key={day.view_date} className="flex-1 flex flex-col items-center h-full justify-end group relative min-w-0">
                      <div className="opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none absolute -top-11 bg-neutral-900 text-white text-[10px] font-semibold px-2 py-1 rounded-lg whitespace-nowrap z-20 shadow-lg">
                        {shortDate}: {day.total_views} visitas ({day.unique_visitors} únicos)
                      </div>
                      <div className="w-full flex-1 flex items-end justify-center">
                        <div
                          className={`w-full max-w-[26px] rounded-t-md transition-all duration-300 ${
                            day.total_views > 0 ? 'bg-primary group-hover:bg-primary-dark' : 'bg-neutral-100'
                          }`}
                          style={{ height: `${pct}%` }}
                        />
                      </div>
                      <span className="text-[10px] text-neutral-400 mt-1.5 truncate max-w-full">
                        {dailyViews.length <= 14 ? shortDate : (Number(day.view_date.slice(8)) % 3 === 0 ? shortDate : '')}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Canais de Origem */}
            <div className="bg-white p-6 rounded-2xl border border-neutral-100 shadow-sm flex flex-col">
              <div className="mb-4">
                <h2 className="text-base font-display font-bold text-neutral-900">Origem do Tráfego</h2>
                <p className="text-xs text-neutral-500">De onde os clientes chegam aos eventos</p>
              </div>

              {summary.sortedSources.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center py-8 text-neutral-400">
                  <Eye size={28} className="mb-2 text-neutral-300" />
                  <p className="text-xs font-medium text-neutral-500">Sem origem registrada neste período</p>
                  <p className="text-[11px] text-neutral-400 mt-1 max-w-[220px]">
                    Assim que clientes abrirem links dos eventos, a divisão por WhatsApp, Instagram, Google e Direto aparece aqui.
                  </p>
                </div>
              ) : (
                <div className="space-y-3.5 flex-1">
                  {summary.sortedSources.map(([src, count]) => {
                    const meta = SOURCE_META[src] || SOURCE_META.other;
                    const pct = summary.totalViews > 0 ? Math.round((count / summary.totalViews) * 100) : 0;
                    return (
                      <div key={src}>
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="font-bold text-neutral-700">{meta.label}</span>
                          <span className="text-neutral-500 font-semibold">
                            {count.toLocaleString('pt-BR')} <span className="text-neutral-400">({pct}%)</span>
                          </span>
                        </div>
                        <div className="w-full h-2 bg-neutral-100 rounded-full overflow-hidden">
                          <div className={`h-full rounded-full ${meta.barClass}`} style={{ width: `${Math.max(4, pct)}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Barra de Filtros e Ordenação */}
          <div className="bg-white p-4 rounded-2xl border border-neutral-100 shadow-sm flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
            <div className="relative flex-1 min-w-[220px]">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar evento, fotógrafo, local ou categoria..."
                className="w-full pl-10 pr-4 py-2.5 bg-neutral-50 border border-neutral-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary focus:bg-white text-neutral-900"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1.5">
                <Filter size={14} className="text-neutral-400 hidden sm:block" />
                <select
                  value={selectedPhotographerId}
                  onChange={(e) => setSelectedPhotographerId(e.target.value)}
                  className="px-3 py-2.5 bg-neutral-50 border border-neutral-200 rounded-xl text-xs font-semibold text-neutral-800 focus:outline-none focus:ring-2 focus:ring-primary cursor-pointer max-w-[210px]"
                >
                  <option value="all">Todos os Fotógrafos ({photographerOptions.length})</option>
                  {photographerOptions.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.totalViews} visitas)
                    </option>
                  ))}
                </select>
              </div>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                className="px-3 py-2.5 bg-neutral-50 border border-neutral-200 rounded-xl text-xs font-semibold text-neutral-800 focus:outline-none focus:ring-2 focus:ring-primary cursor-pointer"
              >
                <option value="views">Ordenar: Mais Visitados</option>
                <option value="unique">Ordenar: Visitantes Únicos</option>
                <option value="revenue">Ordenar: Maior Faturamento</option>
                <option value="sales">Ordenar: Mais Vendidos</option>
                <option value="conversion">Ordenar: Maior Conversão</option>
                <option value="recent">Ordenar: Mais Recentes</option>
              </select>

              <label className="inline-flex items-center gap-2 px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-xl text-xs font-semibold text-neutral-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={onlyWithViews}
                  onChange={(e) => setOnlyWithViews(e.target.checked)}
                  className="accent-primary rounded cursor-pointer"
                />
                <span>Só com visitas</span>
              </label>
            </div>
          </div>

          {/* Tabela Profissional de Todos os Eventos */}
          <div className="bg-white rounded-2xl border border-neutral-100 shadow-sm overflow-hidden">
            <div className="px-5 py-3.5 border-b border-neutral-100 flex items-center justify-between bg-neutral-50/50">
              <span className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                Mostrando {paginatedEvents.length} de {filteredEvents.length} evento(s)
              </span>
              <span className="text-[11px] text-neutral-400">
                Deduplicação anti-F5: 30 min por visitante
              </span>
            </div>

            {filteredEvents.length === 0 ? (
              <div className="p-12 text-center text-neutral-500">
                <BarChart3 size={36} className="mx-auto mb-3 text-neutral-300" />
                <p className="font-bold text-neutral-700">Nenhum evento encontrado com esses filtros</p>
                <p className="text-xs text-neutral-400 mt-1">Tente limpar a busca ou desmarcar &quot;Só com visitas&quot;.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm text-neutral-600 min-w-[960px]">
                  <thead className="bg-neutral-50 text-[11px] font-bold uppercase tracking-wider text-neutral-500 border-b border-neutral-100">
                    <tr>
                      <th className="py-3.5 px-4 w-12 text-center">#</th>
                      <th className="py-3.5 px-4">Evento</th>
                      <th className="py-3.5 px-4">Fotógrafo</th>
                      <th className="py-3.5 px-4">Audiência</th>
                      <th className="py-3.5 px-4 text-center">Origem</th>
                      <th className="py-3.5 px-4 text-center">Fotos</th>
                      <th className="py-3.5 px-4 text-right">Vendas & Conversão</th>
                      <th className="py-3.5 px-4 text-right">Abrir</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {paginatedEvents.map((ev, idx) => {
                      const rank = (currentPage - 1) * itemsPerPage + idx + 1;
                      const barPct = ev.total_views > 0 ? Math.max(6, Math.round((ev.total_views / maxViewsInList) * 100)) : 0;
                      const srcMeta = SOURCE_META[ev.top_source] || SOURCE_META.none;
                      const breakdownTooltip = Object.entries(ev.sources_breakdown || {})
                        .sort((a, b) => Number(b[1]) - Number(a[1]))
                        .map(([k, v]) => `${SOURCE_META[k]?.label || k}: ${v}`)
                        .join(' | ');

                      return (
                        <tr key={ev.event_id} className="hover:bg-neutral-50/70 transition-colors">
                          <td className="py-4 px-4 text-center">
                            {rank <= 3 && ev.total_views > 0 ? (
                              <span
                                className={`inline-flex items-center justify-center w-7 h-7 rounded-full text-xs font-extrabold ${
                                  rank === 1
                                    ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                    : rank === 2
                                      ? 'bg-neutral-200 text-neutral-700'
                                      : 'bg-orange-100 text-orange-800'
                                }`}
                              >
                                {rank}º
                              </span>
                            ) : (
                              <span className="text-xs font-semibold text-neutral-400">{rank}</span>
                            )}
                          </td>

                          <td className="py-4 px-4 max-w-[270px]">
                            <div className="font-bold text-neutral-900 line-clamp-1" title={ev.event_name}>
                              {ev.event_name}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-neutral-500 mt-1">
                              <span className="inline-flex items-center gap-1">
                                <Calendar size={11} className="text-neutral-400" />
                                {formatEventDate(ev.event_date)}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-600 font-medium">
                                {ev.category_name}
                              </span>
                              {ev.is_photos_private && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 font-semibold">
                                  <Lock size={10} /> Facial
                                </span>
                              )}
                              {ev.producer_id && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-semibold">
                                  <Building2 size={10} /> Produtor
                                </span>
                              )}
                            </div>
                            {ev.location && (
                              <div className="text-[11px] text-neutral-400 flex items-center gap-1 mt-0.5 truncate" title={ev.location}>
                                <MapPin size={10} className="shrink-0" />
                                <span className="truncate">{ev.location}</span>
                              </div>
                            )}
                          </td>

                          <td className="py-4 px-4">
                            <div className="flex items-center gap-2.5">
                              <img
                                src={
                                  ev.photographer_avatar_url && ev.photographer_avatar_url !== 'base64_hidden'
                                    ? ev.photographer_avatar_url
                                    : getAvatarFallbackUrl(ev.photographer_name, 36)
                                }
                                alt={ev.photographer_name}
                                className="w-8 h-8 rounded-full object-cover border border-neutral-200 shrink-0"
                                onError={(e) => { e.currentTarget.src = getAvatarFallbackUrl(ev.photographer_name, 36); }}
                              />
                              <div className="min-w-0">
                                <div className="font-semibold text-neutral-800 text-xs truncate max-w-[160px]" title={ev.photographer_name}>
                                  {ev.photographer_name}
                                </div>
                                <div className="text-[11px] text-neutral-400 truncate max-w-[160px]" title={ev.photographer_email}>
                                  {ev.photographer_email}
                                </div>
                              </div>
                            </div>
                          </td>

                          <td className="py-4 px-4 min-w-[180px]">
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="text-base font-display font-bold text-neutral-900">
                                {ev.total_views.toLocaleString('pt-BR')}
                              </span>
                              <span className="text-[11px] font-semibold text-neutral-500">
                                {ev.unique_visitors.toLocaleString('pt-BR')} único{ev.unique_visitors !== 1 ? 's' : ''}
                              </span>
                            </div>
                            <div className="w-full h-1.5 bg-neutral-100 rounded-full overflow-hidden my-1.5">
                              <div className="h-full bg-primary rounded-full" style={{ width: `${barPct}%` }} />
                            </div>
                            <div className="text-[10px] text-neutral-400 flex items-center gap-1">
                              <Clock size={10} />
                              <span>{formatDateTime(ev.last_view_at)}</span>
                            </div>
                          </td>

                          <td className="py-4 px-4 text-center">
                            <span
                              title={breakdownTooltip || 'Sem acessos registrados'}
                              className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold border ${srcMeta.badgeClass}`}
                            >
                              {srcMeta.label}
                            </span>
                          </td>

                          <td className="py-4 px-4 text-center">
                            <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-neutral-100 text-neutral-700">
                              {ev.photos_count.toLocaleString('pt-BR')}
                            </span>
                          </td>

                          <td className="py-4 px-4 text-right">
                            <div className="font-bold text-emerald-700 text-sm flex items-center justify-end gap-1">
                              <DollarSign size={13} className="text-emerald-500" />
                              {ev.revenue.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                            </div>
                            <div className="text-[11px] text-neutral-500 mt-0.5">
                              {ev.sales_count} venda{ev.sales_count !== 1 ? 's' : ''} •{' '}
                              <span className={ev.conversion_rate > 0 ? 'font-bold text-emerald-600' : 'text-neutral-400'}>
                                {ev.conversion_rate.toFixed(1).replace('.', ',')}% conv.
                              </span>
                            </div>
                          </td>

                          <td className="py-4 px-4 text-right">
                            <a
                              href={`/evento/${ev.event_id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => {
                                if (onNavigate && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
                                  // Mantém nova aba para o admin não sair do painel
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-neutral-100 hover:bg-primary hover:text-white text-neutral-700 transition-colors"
                              title="Abrir página pública do evento em nova aba"
                            >
                              <ExternalLink size={13} />
                              <span>Ver</span>
                            </a>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Paginação */}
            {totalPages > 1 && (
              <div className="px-5 py-3.5 border-t border-neutral-100 flex items-center justify-between bg-neutral-50/40">
                <span className="text-xs text-neutral-500">
                  Página <strong>{currentPage}</strong> de <strong>{totalPages}</strong>
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white border border-neutral-200 text-neutral-700 hover:bg-neutral-50 disabled:opacity-40 cursor-pointer"
                  >
                    Anterior
                  </button>
                  <button
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white border border-neutral-200 text-neutral-700 hover:bg-neutral-50 disabled:opacity-40 cursor-pointer"
                  >
                    Próxima
                  </button>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};

export default AdminEventsAnalytics;
