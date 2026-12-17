import React, { useState, useEffect } from 'react';
import {
  Zap,
  Camera,
  Wifi,
  ShieldCheck,
  Sparkles,
  CheckCircle2,
  Clock,
  ArrowRight,
  ScanFace,
  Layers,
  Radio,
} from 'lucide-react';
import type { Page, User } from '../../types';

interface ClicFastPromoSectionProps {
  onNavigate: (page: Page) => void;
  currentUser?: User | null;
}

const PIPELINE_STAGES = [
  {
    id: 0,
    badge: '01 • DISPARO',
    file: 'IMG_4829.JPG',
    status: 'Transmitindo direto da câmera via FTPS...',
    detail: 'Wi-Fi / 4G / 5G • Sem notebook',
    progress: 38,
    latency: '0.9s',
    checks: [
      { label: 'Conexão FTPS criptografada', done: true },
      { label: 'Pasta isolada do evento', done: true },
      { label: 'Marca d\'água + Busca Facial', done: false },
    ],
  },
  {
    id: 1,
    badge: '02 • PROCESSAMENTO IA',
    file: 'IMG_4829.JPG',
    status: 'Aplicando marca d\'água e indexando rostos...',
    detail: 'Original 4K + Preview WebP + IA Facial',
    progress: 76,
    latency: '2.1s',
    checks: [
      { label: 'Conexão FTPS criptografada', done: true },
      { label: 'Original 4K protegido na nuvem', done: true },
      { label: 'Rosto & número de peito detectados', done: true },
    ],
  },
  {
    id: 2,
    badge: '03 • PUBLICADA AO VIVO',
    file: 'IMG_4829.JPG',
    status: 'Foto no ar e pronta para venda no evento!',
    detail: 'Disponível na galeria com preço automático',
    progress: 100,
    latency: '3.6s',
    checks: [
      { label: 'Marca d\'água FotoClic aplicada', done: true },
      { label: 'Busca por Selfie & Número ativa', done: true },
      { label: 'Pronta para compra imediata via PIX', done: true },
    ],
  },
] as const;

const CAMERA_BRANDS = ['CANON', 'SONY', 'NIKON', 'FUJIFILM', 'LEICA'];

const ClicFastPromoSection: React.FC<ClicFastPromoSectionProps> = ({
  onNavigate,
  currentUser,
}) => {
  const [activeStage, setActiveStage] = useState<number>(2);
  const [isAutoPlaying, setIsAutoPlaying] = useState<boolean>(true);

  useEffect(() => {
    if (!isAutoPlaying) return;
    const timer = setInterval(() => {
      setActiveStage((prev) => (prev + 1) % PIPELINE_STAGES.length);
    }, 3400);
    return () => clearInterval(timer);
  }, [isAutoPlaying]);

  const stage = PIPELINE_STAGES[activeStage];
  const isPhotographer = currentUser?.role === 'photographer';

  const handlePrimaryCta = () => {
    if (isPhotographer) {
      onNavigate({ name: 'photographer' });
    } else {
      onNavigate({ name: 'register' });
    }
  };

  return (
    <section
      aria-label="Novidade ClicFast - Em Breve"
      className="py-14 sm:py-20 bg-[#07090B] text-white relative overflow-hidden"
    >
      {/* Subtle architectural grid & directional ambient accents */}
      <div
        className="absolute inset-0 opacity-[0.06] pointer-events-none"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(255,255,255,0.2) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.2) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
      />
      <div className="absolute -top-32 -left-24 w-[420px] h-[420px] bg-primary/15 rounded-full blur-[140px] pointer-events-none" />
      <div className="absolute -bottom-32 -right-24 w-[380px] h-[380px] bg-amber-500/12 rounded-full blur-[140px] pointer-events-none" />

      <div className="container mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
        {/* Main Editorial Stage Frame with Camera Viewfinder Brackets */}
        <div className="relative rounded-3xl bg-[#0D1115]/95 border border-neutral-800 p-6 sm:p-10 lg:p-14 shadow-2xl overflow-hidden">
          {/* Viewfinder Corner Marks */}
          <span className="pointer-events-none absolute top-4 left-4 w-5 h-5 border-t-2 border-l-2 border-primary/60 rounded-tl-sm" />
          <span className="pointer-events-none absolute top-4 right-4 w-5 h-5 border-t-2 border-r-2 border-amber-400/70 rounded-tr-sm" />
          <span className="pointer-events-none absolute bottom-4 left-4 w-5 h-5 border-b-2 border-l-2 border-neutral-700 rounded-bl-sm" />
          <span className="pointer-events-none absolute bottom-4 right-4 w-5 h-5 border-b-2 border-r-2 border-primary/60 rounded-br-sm" />

          {/* Top Announcement Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-7">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-black uppercase tracking-wider bg-amber-400 text-neutral-950 shadow-[0_0_24px_rgba(251,191,36,0.35)]">
                <Clock className="w-3.5 h-3.5 stroke-[2.6]" />
                Em Breve
              </span>
              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider bg-primary/15 text-primary border border-primary/35">
                <Zap className="w-3.5 h-3.5 fill-primary" />
                Novidade FotoClic • ClicFast
              </span>
            </div>

            <span className="hidden sm:inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-widest text-neutral-400 bg-neutral-900/90 border border-neutral-800 px-3 py-1.5 rounded-full">
              <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
              FTP / FTPS Direto da Câmera
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            {/* Left Column: High-Impact Copy & 3-Step Story (7 cols) */}
            <div className="lg:col-span-7 space-y-6">
              <div>
                <h2 className="text-3xl sm:text-4xl lg:text-5xl font-display font-black text-white leading-[1.08] tracking-tight">
                  Conheça o <span className="text-primary">ClicFast</span>: da sua câmera{' '}
                  <span className="text-amber-400">direto para a venda</span>.
                </h2>
                <p className="mt-4 text-neutral-300 text-base sm:text-lg leading-relaxed max-w-prose">
                  Fotografe no evento e veja suas fotos caírem automaticamente na galeria da FotoClic
                  em segundos — já com <strong className="text-white">marca d&apos;água</strong>,{' '}
                  <strong className="text-white">preço definido</strong> e{' '}
                  <strong className="text-white">reconhecimento facial ativo</strong>. Sem passar
                  pelo computador e sem perder o calor do momento.
                </p>
              </div>

              {/* 3 Clear Steps (Miller's Law) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-1">
                <div className="rounded-2xl bg-neutral-900/90 border border-neutral-800 p-4 hover:border-primary/40 transition-colors">
                  <div className="flex items-center justify-between mb-2.5">
                    <span className="font-mono text-xs font-black text-primary bg-primary/10 px-2 py-0.5 rounded-md">
                      01
                    </span>
                    <Layers className="w-4 h-4 text-neutral-400" />
                  </div>
                  <h3 className="text-sm font-bold text-white leading-snug">
                    Crie a pasta do evento
                  </h3>
                  <p className="text-xs text-neutral-400 mt-1 leading-relaxed">
                    Ative o ClicFast no painel e receba seu endereço, usuário e senha exclusivos.
                  </p>
                </div>

                <div className="rounded-2xl bg-neutral-900/90 border border-neutral-800 p-4 hover:border-primary/40 transition-colors">
                  <div className="flex items-center justify-between mb-2.5">
                    <span className="font-mono text-xs font-black text-primary bg-primary/10 px-2 py-0.5 rounded-md">
                      02
                    </span>
                    <Camera className="w-4 h-4 text-neutral-400" />
                  </div>
                  <h3 className="text-sm font-bold text-white leading-snug">
                    Conecte na câmera
                  </h3>
                  <p className="text-xs text-neutral-400 mt-1 leading-relaxed">
                    Insira os dados no menu FTP da sua câmera profissional conectada ao Wi-Fi ou 5G.
                  </p>
                </div>

                <div className="rounded-2xl bg-neutral-900/90 border border-neutral-800 p-4 hover:border-primary/40 transition-colors">
                  <div className="flex items-center justify-between mb-2.5">
                    <span className="font-mono text-xs font-black text-amber-400 bg-amber-400/10 px-2 py-0.5 rounded-md">
                      03
                    </span>
                    <Zap className="w-4 h-4 text-amber-400" />
                  </div>
                  <h3 className="text-sm font-bold text-white leading-snug">
                    Clicou, publicou, vendeu
                  </h3>
                  <p className="text-xs text-neutral-400 mt-1 leading-relaxed">
                    Enquanto você ainda fotografa, o atleta já encontra a foto e compra na hora.
                  </p>
                </div>
              </div>

              {/* Trust / Capability Pills */}
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-neutral-300 pt-1">
                <span className="inline-flex items-center gap-1.5">
                  <Wifi className="w-4 h-4 text-primary" />
                  Zero cabos ou notebook no evento
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <ScanFace className="w-4 h-4 text-primary" />
                  IA Facial &amp; Número de Peito automáticos
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-primary" />
                  Transferência FTPS criptografada
                </span>
              </div>

              {/* Primary CTA + Em Breve Notice */}
              <div className="pt-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-4">
                <button
                  type="button"
                  onClick={handlePrimaryCta}
                  className="group inline-flex items-center justify-center gap-2.5 min-h-[52px] px-7 py-3.5 rounded-2xl font-black text-sm uppercase tracking-wider text-neutral-950 bg-primary hover:bg-primary-light transition-all duration-300 shadow-[0_0_28px_rgba(32,201,51,0.32)] hover:shadow-[0_0_38px_rgba(32,201,51,0.5)] hover:-translate-y-0.5 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {isPhotographer ? 'Acessar Meu Painel' : 'Quero ser Fotógrafo FotoClic'}
                  </span>
                  <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                </button>

                <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-amber-400/10 border border-amber-400/30">
                  <Clock className="w-4 h-4 text-amber-400 shrink-0" />
                  <p className="text-xs text-amber-200 leading-snug">
                    <strong className="text-amber-300 uppercase tracking-wide">Em breve:</strong>{' '}
                    liberação oficial para todos os fotógrafos cadastrados.
                  </p>
                </div>
              </div>
            </div>

            {/* Right Column: Interactive Camera-to-Gallery Live Telemetry Card (5 cols) */}
            <div className="lg:col-span-5">
              <div className="rounded-3xl bg-[#070A0D] border border-neutral-800 p-5 sm:p-6 shadow-2xl relative overflow-hidden">
                {/* Camera LCD Top Bar */}
                <div className="flex items-center justify-between pb-4 mb-4 border-b border-neutral-800/90">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold text-primary">
                      <Radio className="w-3.5 h-3.5 animate-pulse" />
                      CLICFAST LINK
                    </span>
                    <span className="text-neutral-700">•</span>
                    <span className="font-mono text-[11px] text-neutral-400">
                      1/2000s • f/2.8
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-400/15 text-amber-300 border border-amber-400/40">
                    Em Breve
                  </span>
                </div>

                {/* Interactive Stage Selector */}
                <div className="grid grid-cols-3 gap-1.5 bg-neutral-900 p-1 rounded-xl border border-neutral-800 mb-5">
                  {['1. Câmera', '2. Nuvem IA', '3. Galeria'].map((label, idx) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => {
                        setIsAutoPlaying(false);
                        setActiveStage(idx);
                      }}
                      className={`min-h-[44px] py-2 px-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                        activeStage === idx
                          ? 'bg-primary text-neutral-950 font-black shadow-sm'
                          : 'text-neutral-400 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* Live Transfer Monitor Box */}
                <div className="rounded-2xl bg-neutral-900/95 border border-neutral-800 p-4 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-11 rounded-xl bg-primary/15 border border-primary/30 flex items-center justify-center text-primary shrink-0">
                        <Camera className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <span className="block font-mono text-[10px] font-bold uppercase tracking-wider text-primary">
                          {stage.badge}
                        </span>
                        <p className="font-mono text-sm font-bold text-white truncate">
                          {stage.file}
                        </p>
                        <p className="text-[11px] text-neutral-400 truncate">{stage.detail}</p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="block font-mono text-[10px] text-neutral-500 uppercase">
                        Tempo
                      </span>
                      <span className="font-mono text-base font-black text-amber-400">
                        {stage.latency}
                      </span>
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-1.5">
                      <span className="text-neutral-300 font-medium">{stage.status}</span>
                      <span className="font-mono font-bold text-primary">{stage.progress}%</span>
                    </div>
                    <div className="w-full h-2 bg-neutral-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-primary to-emerald-400 rounded-full transition-all duration-500"
                        style={{ width: `${stage.progress}%` }}
                      />
                    </div>
                  </div>

                  {/* Pipeline Checklist */}
                  <div className="space-y-2 pt-1 border-t border-neutral-800/80">
                    {stage.checks.map((item) => (
                      <div
                        key={item.label}
                        className="flex items-center justify-between text-xs"
                      >
                        <span
                          className={`flex items-center gap-2 ${
                            item.done ? 'text-neutral-200' : 'text-neutral-500'
                          }`}
                        >
                          <CheckCircle2
                            className={`w-4 h-4 shrink-0 ${
                              item.done ? 'text-primary' : 'text-neutral-700'
                            }`}
                          />
                          {item.label}
                        </span>
                        <span
                          className={`font-mono text-[10px] uppercase font-bold ${
                            item.done ? 'text-primary' : 'text-neutral-600'
                          }`}
                        >
                          {item.done ? 'OK' : '...'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Compatible Brands Footer */}
                <div className="mt-5 pt-4 border-t border-neutral-800/80">
                  <p className="text-[10px] font-bold uppercase tracking-widest text-neutral-500 text-center mb-2.5">
                    Compatível com câmeras profissionais com FTP
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5">
                    {CAMERA_BRANDS.map((brand) => (
                      <span
                        key={brand}
                        className="font-mono text-[11px] font-bold tracking-widest text-neutral-400"
                      >
                        {brand}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export default ClicFastPromoSection;
