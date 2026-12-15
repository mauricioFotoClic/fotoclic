import React, { useState, useEffect, useRef } from 'react';
import { Photo, User, Page, Coupon, BulkDiscountRule } from '../types';
import api from '../services/api';
import Spinner from '../components/Spinner';
import { QrCode, CreditCard, Copy, Check, ShieldCheck, AlertCircle, ArrowLeft, ChevronDown, ChevronUp, Sparkles, Lock } from 'lucide-react';

interface CheckoutPageProps {
    cartItemIds: string[];
    currentUser: User | null;
    onPurchaseComplete: (options?: { skipRedirect?: boolean }) => void;
    onNavigate: (page: Page) => void;
}

interface CartGrouping {
    photographerId: string;
    photos: Photo[];
    bulkRules: BulkDiscountRule[];
    appliedBulkRule: BulkDiscountRule | null;
    eligiblePhotoIds?: string[];
}

const formatCPF = (val: string) =>
    val
        .replace(/\D/g, '')
        .slice(0, 11)
        .replace(/(\d{3})(\d)/, '$1.$2')
        .replace(/(\d{3})(\d)/, '$1.$2')
        .replace(/(\d{3})(\d{1,2})$/, '$1-$2');

const formatPhone = (val: string) => {
    const digits = val.replace(/\D/g, '').slice(0, 11);
    if (digits.length <= 2) return digits;
    if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
    if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
};

const formatCardNumber = (val: string) =>
    val.replace(/\D/g, '').replace(/(\d{4})(?=\d)/g, '$1 ').trim().slice(0, 19);

const formatExpiry = (val: string) =>
    val.replace(/\D/g, '').replace(/(\d{2})(\d)/, '$1/$2').slice(0, 5);

const CheckoutPage: React.FC<CheckoutPageProps> = ({ cartItemIds, currentUser, onPurchaseComplete, onNavigate }) => {
    const [photos, setPhotos] = useState<Photo[]>([]);
    const [loading, setLoading] = useState(true);
    const [groupedCart, setGroupedCart] = useState<CartGrouping[]>([]);
    const [appliedCoupon, setAppliedCoupon] = useState<Coupon | null>(null);
    const [mobileSummaryOpen, setMobileSummaryOpen] = useState(false);

    // Dados do Comprador (4 campos juntos: Nome, E-mail, WhatsApp, CPF)
    const [buyerName, setBuyerName] = useState(currentUser?.name || '');
    const [buyerEmail, setBuyerEmail] = useState(currentUser?.email || '');
    const [buyerPhone, setBuyerPhone] = useState(currentUser?.phone ? formatPhone(currentUser.phone) : '');
    const [cpf, setCpf] = useState(currentUser?.cpf ? formatCPF(currentUser.cpf) : '');
    const [recognizedAccount, setRecognizedAccount] = useState(false);
    const leadCapturedKeyRef = useRef<string>('');

    // Pagamento
    const [paymentMethod, setPaymentMethod] = useState<'pix' | 'credit_card'>('pix');
    const [isProcessing, setIsProcessing] = useState(false);
    const [paymentError, setPaymentError] = useState<string | null>(null);

    // PIX ao vivo
    const [pixData, setPixData] = useState<{
        pix_code?: string;
        qr_code_image?: string;
        orderId?: string | number;
        orderToken?: string;
    } | null>(null);
    const [copiedPix, setCopiedPix] = useState(false);
    const [isVerifyingPix, setIsVerifyingPix] = useState(false);
    const [pixVerificationMsg, setPixVerificationMsg] = useState<string | null>(null);
    const [pixSecondsLeft, setPixSecondsLeft] = useState(900); // 15 min amigáveis

    // Cartão
    const [cardNumber, setCardNumber] = useState('');
    const [cardHolder, setCardHolder] = useState(currentUser?.name || '');
    const [cardExpiry, setCardExpiry] = useState('');
    const [cardCvv, setCardCvv] = useState('');
    const [installments, setInstallments] = useState(1);

    // Sincronizar se o usuário logar depois ou já estiver logado
    useEffect(() => {
        if (currentUser) {
            if (!buyerName && currentUser.name) setBuyerName(currentUser.name);
            if (!buyerEmail && currentUser.email) setBuyerEmail(currentUser.email);
            if (!buyerPhone && currentUser.phone) setBuyerPhone(formatPhone(currentUser.phone));
            if (!cpf && currentUser.cpf) setCpf(formatCPF(currentUser.cpf));
            if (!cardHolder && currentUser.name) setCardHolder(currentUser.name);
        }
    }, [currentUser]);

    // Carregar itens do carrinho (funciona COM ou SEM login!)
    useEffect(() => {
        if (cartItemIds.length === 0) {
            setPhotos([]);
            setLoading(false);
            return;
        }

        const loadItems = async () => {
            try {
                const promises = cartItemIds.map((id) => api.getPhotoById(id));
                const results = await Promise.allSettled(promises);
                const validPhotos = results
                    .filter((r): r is PromiseFulfilledResult<Photo> => r.status === 'fulfilled' && !!r.value)
                    .map((r) => r.value);

                if (validPhotos.length > 0) {
                    const groups: Record<string, Photo[]> = {};
                    validPhotos.forEach((p) => {
                        if (!groups[p.photographer_id]) groups[p.photographer_id] = [];
                        groups[p.photographer_id].push(p);
                    });

                    const groupedData: CartGrouping[] = [];
                    for (const [photographerId, pList] of Object.entries(groups)) {
                        const photographer = await api.getPhotographerById(photographerId);
                        const rules = photographer?.bulkDiscountRules || [];

                        const photoEligibilities = await Promise.all(
                            pList.map(async (p) => {
                                if (!p.event_id) return { photo: p, eligible: true };
                                const event = await api.getEventById(p.event_id);
                                const isEligible = event ? event.allow_discounts !== false : true;
                                return { photo: p, eligible: isEligible };
                            })
                        );

                        const eligiblePhotos = photoEligibilities.filter((pe) => pe.eligible).map((pe) => pe.photo);
                        const eligiblePhotoIds = eligiblePhotos.map((p) => p.id);
                        const qty = eligiblePhotos.length;

                        let appliedRule: BulkDiscountRule | null = null;
                        if (qty >= 2 && qty <= 4) appliedRule = rules.find((r) => r.minQuantity === 2) || null;
                        else if (qty >= 5 && qty <= 9) appliedRule = rules.find((r) => r.minQuantity === 5) || null;
                        else if (qty >= 10) appliedRule = rules.find((r) => r.minQuantity === 10) || null;

                        groupedData.push({
                            photographerId,
                            photos: pList,
                            bulkRules: rules,
                            appliedBulkRule: appliedRule,
                            eligiblePhotoIds,
                        });
                    }
                    setGroupedCart(groupedData);
                }

                setPhotos(validPhotos);

                const savedCoupon = localStorage.getItem('appliedCoupon');
                if (savedCoupon) {
                    try {
                        const coupon = JSON.parse(savedCoupon);
                        const validatedCoupon = await api.validateCoupon(coupon.code);
                        if (validatedCoupon) setAppliedCoupon(validatedCoupon);
                        else localStorage.removeItem('appliedCoupon');
                    } catch {
                        localStorage.removeItem('appliedCoupon');
                    }
                }
            } catch (error) {
                console.error('Failed to load checkout items', error);
            } finally {
                setLoading(false);
            }
        };

        loadItems();
    }, [cartItemIds]);

    // Captura silenciosa de lead para o funil de carrinhos abandonados (assim que Nome + E-mail estiverem preenchidos)
    const triggerLeadCapture = async () => {
        const cleanEmail = buyerEmail.trim().toLowerCase();
        const cleanName = buyerName.trim();
        const cleanPhone = buyerPhone.replace(/\D/g, '');
        if (!cleanName || cleanName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || photos.length === 0) {
            return;
        }
        const signature = `${cleanEmail}|${cleanPhone}|${photos.map((p) => p.id).join(',')}`;
        if (leadCapturedKeyRef.current === signature) return;
        leadCapturedKeyRef.current = signature;

        const res = await api.captureCheckoutLead({
            photoIds: photos.map((p) => p.id),
            customer: {
                userId: currentUser?.id,
                name: cleanName,
                email: cleanEmail,
                phone: cleanPhone,
                cpf: cpf.replace(/\D/g, ''),
            },
        });
        if (!currentUser && res.existingAccount) {
            setRecognizedAccount(true);
        }
    };

    // Totais
    const subtotal = photos.reduce((acc, p) => acc + p.price, 0);
    const couponDiscount = appliedCoupon
        ? photos.reduce((acc, photo) => {
              if (!appliedCoupon.photographer_id || photo.photographer_id === appliedCoupon.photographer_id) {
                  return acc + photo.price * (appliedCoupon.discount_percent / 100);
              }
              return acc;
          }, 0)
        : 0;

    let bulkDiscountTotal = 0;
    groupedCart.forEach((group) => {
        if (group.appliedBulkRule) {
            const eligiblePhotos = group.photos.filter((p) => !group.eligiblePhotoIds || group.eligiblePhotoIds.includes(p.id));
            const groupSubtotal = eligiblePhotos.reduce((sum, p) => sum + p.price, 0);
            bulkDiscountTotal += groupSubtotal * (group.appliedBulkRule.discountPercent / 100);
        }
    });

    const total = Math.max(0, subtotal - bulkDiscountTotal - couponDiscount);

    const finalizeAndDeliver = (orderToken?: string) => {
        const currentIds = photos.map((p) => p.id);
        localStorage.removeItem('appliedCoupon');
        localStorage.removeItem('cartItems');
        onPurchaseComplete({ skipRedirect: true });
        if (orderToken) {
            onNavigate({ name: 'order-delivery', token: orderToken });
        } else {
            onNavigate({ name: 'checkout-success', photoIds: currentIds });
        }
    };

    // Contador amigável do PIX (15 min)
    useEffect(() => {
        if (!pixData) return;
        setPixSecondsLeft(900);
        const timer = setInterval(() => {
            setPixSecondsLeft((s) => (s > 0 ? s - 1 : 0));
        }, 1000);
        return () => clearInterval(timer);
    }, [pixData?.orderId]);

    // Polling automático de confirmação do PIX a cada 3 segundos (funciona COM ou SEM login via orderToken!)
    useEffect(() => {
        if (!pixData?.orderId || !pixData?.orderToken) return;
        let active = true;

        const checkNow = async () => {
            try {
                const statusRes = await api.checkOrderStatus(pixData.orderId!, pixData.orderToken!);
                if (statusRes.paid && active) {
                    finalizeAndDeliver(statusRes.orderToken || pixData.orderToken);
                }
            } catch {
                // continua tentando silenciosamente
            }
        };

        const intervalId = setInterval(checkNow, 3000);
        return () => {
            active = false;
            clearInterval(intervalId);
        };
    }, [pixData?.orderId, pixData?.orderToken]);

    const handleCopyPix = () => {
        if (!pixData?.pix_code) return;
        navigator.clipboard.writeText(pixData.pix_code);
        setCopiedPix(true);
        setTimeout(() => setCopiedPix(false), 3000);
    };

    const handleManualVerifyPayment = async () => {
        if (!pixData?.orderId || !pixData?.orderToken) return;
        try {
            setIsVerifyingPix(true);
            setPixVerificationMsg(null);
            const statusRes = await api.checkOrderStatus(pixData.orderId, pixData.orderToken);
            if (statusRes.paid) {
                finalizeAndDeliver(statusRes.orderToken || pixData.orderToken);
            } else {
                setPixVerificationMsg('Pagamento ainda não confirmado pelo banco. Se você acabou de pagar o PIX, aguarde alguns segundos — a liberação é automática.');
            }
        } catch {
            setPixVerificationMsg('Não foi possível consultar agora. A verificação automática continua ativa em segundo plano.');
        } finally {
            setIsVerifyingPix(false);
        }
    };

    const handleCheckoutSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setPaymentError(null);

        const cleanName = buyerName.trim();
        const cleanEmail = buyerEmail.trim().toLowerCase();
        const cleanPhone = buyerPhone.replace(/\D/g, '');
        const cleanCpf = cpf.replace(/\D/g, '');

        if (cleanName.length < 3) {
            setPaymentError('Por favor, informe seu nome completo para emissão do pedido.');
            return;
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
            setPaymentError('Por favor, informe um e-mail válido — enviaremos o link das suas fotos em 4K para ele.');
            return;
        }
        if (cleanPhone.length < 10) {
            setPaymentError('Por favor, informe seu WhatsApp com DDD.');
            return;
        }
        if (cleanCpf.length !== 11) {
            setPaymentError('Por favor, informe um CPF válido com 11 dígitos (exigido pelo Banco Central / PIX).');
            return;
        }

        try {
            setIsProcessing(true);

            const checkoutPayload: any = {
                photoIds: photos.map((p) => p.id),
                couponCode: appliedCoupon?.code,
                paymentMethod,
                customer: {
                    userId: currentUser?.id,
                    name: cleanName,
                    email: cleanEmail,
                    phone: cleanPhone,
                    cpf: cleanCpf,
                },
            };

            if (paymentMethod === 'credit_card') {
                if (!cardNumber || !cardExpiry || !cardCvv) {
                    throw new Error('Preencha número, validade e CVV do cartão de crédito.');
                }
                checkoutPayload.cardData = {
                    card_token: `token_card_${cardNumber.replace(/\D/g, '').slice(-4)}`,
                    installments: Number(installments) || 1,
                    cvv: cardCvv,
                };
            }

            const result = await api.createAppmaxCheckout(checkoutPayload);

            if (paymentMethod === 'pix') {
                setPixData({
                    pix_code: result.pix_code,
                    qr_code_image: result.qr_code_image,
                    orderId: result.orderId,
                    orderToken: result.orderToken,
                });
                window.scrollTo({ top: 0, behavior: 'smooth' });
            } else {
                // Cartão aprovado -> entrega imediata em 4K!
                finalizeAndDeliver(result.orderToken);
            }
        } catch (error: any) {
            console.error('Erro no checkout Appmax:', error);
            setPaymentError(error.message || 'Não foi possível gerar o pagamento agora. Tente novamente.');
        } finally {
            setIsProcessing(false);
        }
    };

    const formatCountdown = (secs: number) => {
        const m = Math.floor(secs / 60);
        const s = secs % 60;
        return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    };

    if (!loading && photos.length === 0) {
        return (
            <div className="bg-neutral-50 min-h-[70vh] flex items-center justify-center p-6">
                <div className="bg-white rounded-3xl border border-neutral-200 p-8 text-center max-w-md w-full shadow-sm">
                    <h2 className="text-xl font-bold text-neutral-900 mb-2">Seu carrinho está vazio</h2>
                    <p className="text-sm text-neutral-500 mb-6">Escolha suas fotos favoritas para finalizar a compra em segundos.</p>
                    <button
                        onClick={() => onNavigate({ name: 'home' })}
                        className="px-6 py-3 rounded-xl bg-primary text-white font-bold text-sm hover:bg-primary-dark transition-colors"
                    >
                        Explorar Eventos
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className="bg-neutral-50 min-h-screen py-6 sm:py-10 pb-28 lg:pb-12">
            <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-6xl">
                {/* Barra superior limpa */}
                <div className="flex items-center justify-between mb-5">
                    <button
                        onClick={() => onNavigate({ name: 'cart' })}
                        className="inline-flex items-center text-sm font-semibold text-neutral-500 hover:text-neutral-900 transition-colors group"
                    >
                        <ArrowLeft size={18} className="mr-1.5 group-hover:-translate-x-1 transition-transform" />
                        Voltar ao Carrinho
                    </button>

                    {!currentUser && (
                        <button
                            type="button"
                            onClick={() => onNavigate({ name: 'login' })}
                            className="text-xs font-semibold text-neutral-600 hover:text-primary transition-colors"
                        >
                            Já tem conta? <span className="underline text-primary">Entrar</span>
                        </button>
                    )}
                </div>

                {/* Resumo retrátil Mobile (mantém pagamento visível acima da dobra!) */}
                {!loading && (
                    <div className="lg:hidden mb-5 bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
                        <button
                            type="button"
                            onClick={() => setMobileSummaryOpen((o) => !o)}
                            className="w-full px-4 py-3.5 flex items-center justify-between text-left"
                        >
                            <div className="flex items-center gap-2.5 min-w-0">
                                <div className="flex -space-x-2 shrink-0">
                                    {photos.slice(0, 3).map((p) => (
                                        <img
                                            key={p.id}
                                            src={p.preview_url}
                                            alt={p.title}
                                            className="w-9 h-9 rounded-lg object-cover border-2 border-white shadow-xs"
                                        />
                                    ))}
                                </div>
                                <div className="min-w-0">
                                    <p className="text-xs font-semibold text-neutral-500">
                                        {photos.length} {photos.length === 1 ? 'foto em 4K' : 'fotos em 4K'}
                                    </p>
                                    <p className="text-xs text-primary font-semibold flex items-center gap-1">
                                        {mobileSummaryOpen ? 'Ocultar itens' : 'Ver itens do pedido'}
                                        {mobileSummaryOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                                    </p>
                                </div>
                            </div>
                            <span className="font-display font-extrabold text-xl text-neutral-900">
                                R$ {total.toFixed(2).replace('.', ',')}
                            </span>
                        </button>

                        {mobileSummaryOpen && (
                            <div className="px-4 pb-4 pt-2 border-t border-neutral-100 space-y-2.5">
                                {photos.map((photo) => (
                                    <div key={photo.id} className="flex items-center justify-between gap-2 text-xs">
                                        <span className="text-neutral-700 truncate">{photo.title}</span>
                                        <span className="font-bold text-neutral-900 shrink-0">
                                            R$ {photo.price.toFixed(2).replace('.', ',')}
                                        </span>
                                    </div>
                                ))}
                                {(bulkDiscountTotal > 0 || couponDiscount > 0) && (
                                    <div className="pt-2 border-t border-dashed border-neutral-200 text-xs text-emerald-700 font-semibold flex justify-between">
                                        <span>Descontos aplicados</span>
                                        <span>- R$ {(bulkDiscountTotal + couponDiscount).toFixed(2).replace('.', ',')}</span>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                    {loading ? (
                        <div className="lg:col-span-12">
                            <Spinner size="lg" fullHeight={true} label="Preparando seu checkout expresso..." />
                        </div>
                    ) : (
                        <>
                            {/* Coluna Principal: One-Tap Checkout */}
                            <div className="lg:col-span-7">
                                <div className="mb-5">
                                    <div className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full mb-2">
                                        <Sparkles size={13} />
                                        Compra rápida sem precisar criar senha
                                    </div>
                                    <h1 className="text-2xl sm:text-3xl font-display font-extrabold text-neutral-900">
                                        Finalizar Pedido
                                    </h1>
                                    <p className="text-sm text-neutral-500 mt-0.5">
                                        Download imediato em alta resolução assim que o pagamento for confirmado.
                                    </p>
                                </div>

                                <div className="bg-white rounded-3xl shadow-sm border border-neutral-200 p-5 sm:p-8">
                                    {pixData ? (
                                        /* TELA DE PIX AO VIVO COM DETECÇÃO AUTOMÁTICA A CADA 3s */
                                        <div className="space-y-5 text-center animate-in fade-in duration-300">
                                            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
                                                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                                                PIX Gerado • Expira em {formatCountdown(pixSecondsLeft)}
                                            </div>

                                            <div>
                                                <h2 className="text-xl sm:text-2xl font-display font-extrabold text-neutral-900">
                                                    Pague R$ {total.toFixed(2).replace('.', ',')} com PIX
                                                </h2>
                                                <p className="text-xs sm:text-sm text-neutral-500 mt-1 max-w-md mx-auto">
                                                    Copie o código abaixo, pague no app do seu banco e <strong>volte para esta tela</strong> — suas fotos em 4K liberam sozinhas em segundos!
                                                </p>
                                            </div>

                                            {pixData.qr_code_image && (
                                                <div className="p-3.5 bg-white rounded-2xl border-2 border-neutral-100 inline-block shadow-sm">
                                                    <img src={pixData.qr_code_image} alt="QR Code PIX" className="w-44 h-44 sm:w-48 sm:h-48 mx-auto" />
                                                </div>
                                            )}

                                            {/* Botão Gigante Copiar Código PIX (Foco Mobile!) */}
                                            <div className="space-y-2.5 max-w-md mx-auto">
                                                <button
                                                    type="button"
                                                    onClick={handleCopyPix}
                                                    className={`w-full py-4 px-5 rounded-2xl text-base font-extrabold text-white flex items-center justify-center gap-2 shadow-lg transition-all active:scale-[0.98] ${
                                                        copiedPix ? 'bg-emerald-600' : 'bg-primary hover:bg-primary-dark'
                                                    }`}
                                                >
                                                    {copiedPix ? <Check size={20} /> : <Copy size={20} />}
                                                    {copiedPix ? 'Código PIX Copiado! Cole no app do banco' : 'Copiar Código PIX Copia e Cola'}
                                                </button>

                                                <input
                                                    type="text"
                                                    readOnly
                                                    value={pixData.pix_code || ''}
                                                    onClick={handleCopyPix}
                                                    className="w-full text-[11px] font-mono bg-neutral-100 border border-neutral-200 rounded-xl px-3 py-2 text-neutral-600 text-center truncate cursor-pointer"
                                                />
                                            </div>

                                            <div className="pt-4 border-t border-neutral-100 space-y-3 max-w-md mx-auto">
                                                <div className="flex items-center justify-center gap-2 text-xs font-semibold text-neutral-600">
                                                    <Spinner size="sm" />
                                                    <span>Verificando pagamento automaticamente a cada 3 segundos...</span>
                                                </div>

                                                <button
                                                    type="button"
                                                    disabled={isVerifyingPix}
                                                    onClick={handleManualVerifyPayment}
                                                    className="w-full py-3 rounded-xl border border-neutral-300 bg-white hover:bg-neutral-50 text-neutral-800 text-xs font-bold transition-colors disabled:opacity-50"
                                                >
                                                    {isVerifyingPix ? 'Consultando banco...' : 'Já fiz o PIX — Verificar agora'}
                                                </button>

                                                {pixVerificationMsg && (
                                                    <div className="p-3 bg-amber-50 border border-amber-200 text-amber-900 rounded-xl text-xs text-left leading-relaxed">
                                                        ⏳ {pixVerificationMsg}
                                                    </div>
                                                )}

                                                {/* Orientações claras de onde baixar as fotos após a confirmação */}
                                                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-left space-y-2.5">
                                                    <p className="text-xs font-extrabold text-slate-900 uppercase tracking-wide">
                                                        📥 Como acessar suas fotos após o pagamento:
                                                    </p>
                                                    <ul className="space-y-2 text-xs text-slate-700 leading-relaxed">
                                                        <li className="flex items-start gap-2">
                                                            <span className="shrink-0 font-bold text-emerald-600">1.</span>
                                                            <span>
                                                                <strong>Aqui mesmo nesta tela:</strong> assim que o banco confirmar o PIX, o download em 4K (sem marca d'água) abre automaticamente em poucos segundos.
                                                            </span>
                                                        </li>
                                                        <li className="flex items-start gap-2">
                                                            <span className="shrink-0 font-bold text-emerald-600">2.</span>
                                                            <span>
                                                                <strong>Pelo seu e-mail{buyerEmail ? ` (${buyerEmail})` : ''}:</strong> mesmo que você feche esta aba, enviaremos um link direto para baixar suas fotos a qualquer momento sem precisar de senha.
                                                            </span>
                                                        </li>
                                                        <li className="flex items-start gap-2">
                                                            <span className="shrink-0 font-bold text-emerald-600">3.</span>
                                                            <span>
                                                                <strong>Pelo painel "Minhas Compras":</strong> se você já tem conta cadastrada, suas fotos ficam salvas lá automaticamente. Se for sua primeira compra, poderá criar uma senha opcional logo após o pagamento (ou baixar sempre pelo link do e-mail).
                                                            </span>
                                                        </li>
                                                    </ul>
                                                </div>

                                                <button
                                                    type="button"
                                                    onClick={() => setPixData(null)}
                                                    className="text-xs text-neutral-400 hover:text-neutral-700 underline"
                                                >
                                                    Alterar forma de pagamento ou dados
                                                </button>
                                            </div>
                                        </div>
                                    ) : (
                                        /* FORMULÁRIO ÚNICO DE COMPRA EXPRESSA */
                                        <form id="one-tap-checkout-form" onSubmit={handleCheckoutSubmit} className="space-y-6">
                                            {/* Bloco 1: 4 Campos Juntos (Nome, E-mail, WhatsApp, CPF) */}
                                            <div>
                                                <div className="flex items-center justify-between mb-3">
                                                    <h2 className="text-sm font-bold text-neutral-900 flex items-center gap-2">
                                                        <span className="w-5 h-5 rounded-full bg-neutral-900 text-white text-[11px] flex items-center justify-center font-bold">1</span>
                                                        Para onde enviamos suas fotos em 4K?
                                                    </h2>
                                                    {currentUser && (
                                                        <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                                                            ✓ Logado
                                                        </span>
                                                    )}
                                                </div>

                                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                                    <div>
                                                        <label className="block text-[11px] font-bold text-neutral-600 uppercase tracking-wider mb-1">
                                                            Nome Completo
                                                        </label>
                                                        <input
                                                            type="text"
                                                            required
                                                            autoComplete="name"
                                                            value={buyerName}
                                                            onChange={(e) => {
                                                                setBuyerName(e.target.value);
                                                                if (!cardHolder) setCardHolder(e.target.value);
                                                            }}
                                                            onBlur={triggerLeadCapture}
                                                            placeholder="Ex.: Maria Silva"
                                                            className="w-full bg-white border border-neutral-300 rounded-xl px-3.5 py-2.5 text-sm text-neutral-900 focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                                                        />
                                                    </div>

                                                    <div>
                                                        <label className="block text-[11px] font-bold text-neutral-600 uppercase tracking-wider mb-1">
                                                            E-mail (recebe link 4K)
                                                        </label>
                                                        <input
                                                            type="email"
                                                            required
                                                            autoComplete="email"
                                                            value={buyerEmail}
                                                            onChange={(e) => {
                                                                setBuyerEmail(e.target.value);
                                                                setRecognizedAccount(false);
                                                            }}
                                                            onBlur={triggerLeadCapture}
                                                            placeholder="seu@email.com"
                                                            className="w-full bg-white border border-neutral-300 rounded-xl px-3.5 py-2.5 text-sm text-neutral-900 focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                                                        />
                                                    </div>

                                                    <div>
                                                        <label className="block text-[11px] font-bold text-neutral-600 uppercase tracking-wider mb-1">
                                                            WhatsApp com DDD
                                                        </label>
                                                        <input
                                                            type="tel"
                                                            inputMode="tel"
                                                            required
                                                            autoComplete="tel"
                                                            value={buyerPhone}
                                                            onChange={(e) => setBuyerPhone(formatPhone(e.target.value))}
                                                            onBlur={triggerLeadCapture}
                                                            placeholder="(11) 99999-9999"
                                                            className="w-full bg-white border border-neutral-300 rounded-xl px-3.5 py-2.5 text-sm text-neutral-900 font-mono focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                                                        />
                                                    </div>

                                                    <div>
                                                        <label className="block text-[11px] font-bold text-neutral-600 uppercase tracking-wider mb-1">
                                                            CPF (para emissão PIX/Cartão)
                                                        </label>
                                                        <input
                                                            type="text"
                                                            inputMode="numeric"
                                                            required
                                                            value={cpf}
                                                            onChange={(e) => setCpf(formatCPF(e.target.value))}
                                                            onBlur={triggerLeadCapture}
                                                            placeholder="000.000.000-00"
                                                            className="w-full bg-white border border-neutral-300 rounded-xl px-3.5 py-2.5 text-sm text-neutral-900 font-mono focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                                                        />
                                                    </div>
                                                </div>

                                                {recognizedAccount && !currentUser && (
                                                    <div className="mt-2.5 px-3 py-2 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 flex items-center justify-between gap-2">
                                                        <span>Encontramos seu e-mail! Pode finalizar normalmente — suas fotos ficarão salvas na sua conta.</span>
                                                    </div>
                                                )}
                                            </div>

                                            {/* Bloco 2: Escolha do Pagamento */}
                                            <div className="pt-4 border-t border-neutral-100">
                                                <h2 className="text-sm font-bold text-neutral-900 flex items-center gap-2 mb-3">
                                                    <span className="w-5 h-5 rounded-full bg-neutral-900 text-white text-[11px] flex items-center justify-center font-bold">2</span>
                                                    Escolha como pagar
                                                </h2>

                                                <div className="grid grid-cols-2 gap-3">
                                                    <button
                                                        type="button"
                                                        onClick={() => { setPaymentMethod('pix'); setPaymentError(null); }}
                                                        className={`relative flex flex-col items-center justify-center gap-1 p-3.5 rounded-2xl border text-sm font-bold transition-all ${
                                                            paymentMethod === 'pix'
                                                                ? 'border-emerald-600 bg-emerald-50/70 text-emerald-900 ring-2 ring-emerald-500/20'
                                                                : 'border-neutral-200 hover:border-neutral-300 text-neutral-600 bg-white'
                                                        }`}
                                                    >
                                                        <span className="absolute -top-2.5 right-2 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-emerald-600 text-white shadow-xs">
                                                            Mais rápido
                                                        </span>
                                                        <QrCode size={20} className={paymentMethod === 'pix' ? 'text-emerald-600' : 'text-neutral-500'} />
                                                        <span>PIX Instantâneo</span>
                                                        <span className="text-[11px] font-normal text-neutral-500">Libera em segundos</span>
                                                    </button>

                                                    <button
                                                        type="button"
                                                        onClick={() => { setPaymentMethod('credit_card'); setPaymentError(null); }}
                                                        className={`flex flex-col items-center justify-center gap-1 p-3.5 rounded-2xl border text-sm font-bold transition-all ${
                                                            paymentMethod === 'credit_card'
                                                                ? 'border-primary bg-primary/5 text-neutral-900 ring-2 ring-primary/20'
                                                                : 'border-neutral-200 hover:border-neutral-300 text-neutral-600 bg-white'
                                                        }`}
                                                    >
                                                        <CreditCard size={20} className={paymentMethod === 'credit_card' ? 'text-primary' : 'text-neutral-500'} />
                                                        <span>Cartão de Crédito</span>
                                                        <span className="text-[11px] font-normal text-neutral-500">Até 21x</span>
                                                    </button>
                                                </div>

                                                {paymentMethod === 'credit_card' && (
                                                    <div className="mt-4 space-y-3.5 p-4 rounded-2xl bg-neutral-50 border border-neutral-200/80 animate-in fade-in duration-200">
                                                        <div>
                                                            <label className="block text-[11px] font-bold text-neutral-600 uppercase tracking-wider mb-1">
                                                                Número do Cartão
                                                            </label>
                                                            <input
                                                                type="text"
                                                                inputMode="numeric"
                                                                required
                                                                value={cardNumber}
                                                                onChange={(e) => setCardNumber(formatCardNumber(e.target.value))}
                                                                placeholder="0000 0000 0000 0000"
                                                                className="w-full bg-white border border-neutral-300 rounded-xl px-3.5 py-2.5 text-sm font-mono text-neutral-900 focus:outline-none focus:border-primary"
                                                            />
                                                        </div>

                                                        <div>
                                                            <label className="block text-[11px] font-bold text-neutral-600 uppercase tracking-wider mb-1">
                                                                Nome Impresso no Cartão
                                                            </label>
                                                            <input
                                                                type="text"
                                                                required
                                                                value={cardHolder}
                                                                onChange={(e) => setCardHolder(e.target.value)}
                                                                placeholder="NOME COMO NO CARTÃO"
                                                                className="w-full bg-white border border-neutral-300 rounded-xl px-3.5 py-2.5 text-sm uppercase text-neutral-900 focus:outline-none focus:border-primary"
                                                            />
                                                        </div>

                                                        <div className="grid grid-cols-2 gap-3">
                                                            <div>
                                                                <label className="block text-[11px] font-bold text-neutral-600 uppercase tracking-wider mb-1">
                                                                    Validade
                                                                </label>
                                                                <input
                                                                    type="text"
                                                                    inputMode="numeric"
                                                                    required
                                                                    value={cardExpiry}
                                                                    onChange={(e) => setCardExpiry(formatExpiry(e.target.value))}
                                                                    placeholder="MM/AA"
                                                                    className="w-full bg-white border border-neutral-300 rounded-xl px-3.5 py-2.5 text-sm font-mono text-neutral-900 focus:outline-none focus:border-primary"
                                                                />
                                                            </div>
                                                            <div>
                                                                <label className="block text-[11px] font-bold text-neutral-600 uppercase tracking-wider mb-1">
                                                                    CVV
                                                                </label>
                                                                <input
                                                                    type="password"
                                                                    inputMode="numeric"
                                                                    maxLength={4}
                                                                    required
                                                                    value={cardCvv}
                                                                    onChange={(e) => setCardCvv(e.target.value.replace(/\D/g, ''))}
                                                                    placeholder="123"
                                                                    className="w-full bg-white border border-neutral-300 rounded-xl px-3.5 py-2.5 text-sm font-mono text-neutral-900 focus:outline-none focus:border-primary"
                                                                />
                                                            </div>
                                                        </div>

                                                        <div>
                                                            <label className="block text-[11px] font-bold text-neutral-600 uppercase tracking-wider mb-1">
                                                                Parcelamento
                                                            </label>
                                                            <select
                                                                value={installments}
                                                                onChange={(e) => setInstallments(Number(e.target.value))}
                                                                className="w-full bg-white border border-neutral-300 rounded-xl px-3.5 py-2.5 text-sm text-neutral-900 focus:outline-none focus:border-primary"
                                                            >
                                                                {Array.from({ length: 21 }, (_, i) => i + 1).map((num) => (
                                                                    <option key={num} value={num}>
                                                                        {num}x de R$ {(total / num).toFixed(2).replace('.', ',')} {num === 1 ? '(à vista)' : ''}
                                                                    </option>
                                                                ))}
                                                            </select>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>

                                            {paymentError && (
                                                <div className="p-3.5 bg-red-50 border border-red-200 rounded-2xl text-red-700 text-xs flex items-start gap-2.5">
                                                    <AlertCircle size={17} className="shrink-0 mt-0.5" />
                                                    <p className="font-medium">{paymentError}</p>
                                                </div>
                                            )}

                                            {/* Botão Principal Desktop */}
                                            <div className="space-y-3">
                                                <button
                                                    type="submit"
                                                    disabled={isProcessing}
                                                    className="w-full py-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl font-extrabold shadow-lg shadow-emerald-600/20 transition-all active:scale-[0.99] disabled:opacity-50 flex items-center justify-center gap-2 text-base"
                                                >
                                                    {isProcessing ? (
                                                        <><Spinner size="sm" /> Gerando pagamento seguro...</>
                                                    ) : paymentMethod === 'pix' ? (
                                                        <><QrCode size={20} /> Gerar PIX Instantâneo • R$ {total.toFixed(2).replace('.', ',')}</>
                                                    ) : (
                                                        <><Lock size={18} /> Pagar R$ {total.toFixed(2).replace('.', ',')} com Cartão</>
                                                    )}
                                                </button>

                                                <p className="text-[11px] text-center text-neutral-500 leading-relaxed">
                                                    <ShieldCheck size={13} className="inline text-emerald-600 mr-1 -mt-0.5" />
                                                    Ambiente criptografado Appmax. Ao finalizar, você concorda com os{' '}
                                                    <button
                                                        type="button"
                                                        onClick={() => onNavigate({ name: 'terms' })}
                                                        className="underline font-semibold text-neutral-700 hover:text-primary"
                                                    >
                                                        Termos de Compra Digital
                                                    </button>
                                                    . Download em 4K liberado imediatamente após confirmação.
                                                </p>
                                            </div>
                                        </form>
                                    )}
                                </div>
                            </div>

                            {/* Coluna Lateral Desktop: Resumo do Pedido */}
                            <div className="hidden lg:block lg:col-span-5">
                                <div className="bg-white rounded-3xl shadow-sm border border-neutral-200 p-6 sm:p-7 sticky top-24">
                                    <h2 className="text-base font-bold text-neutral-900 mb-5 border-b border-neutral-100 pb-3.5">
                                        Resumo do Pedido ({photos.length} {photos.length === 1 ? 'foto' : 'fotos'})
                                    </h2>

                                    <div className="space-y-3.5 mb-5 max-h-[340px] overflow-y-auto pr-1">
                                        {photos.map((photo) => (
                                            <div key={photo.id} className="flex items-center justify-between gap-3">
                                                <div className="flex items-center gap-3 min-w-0">
                                                    <div className="w-14 h-12 rounded-xl bg-neutral-100 overflow-hidden shrink-0 border border-neutral-100">
                                                        <img src={photo.preview_url} alt={photo.title} className="w-full h-full object-cover" />
                                                    </div>
                                                    <div className="min-w-0">
                                                        <p className="text-sm font-semibold text-neutral-800 truncate" title={photo.title}>
                                                            {photo.title}
                                                        </p>
                                                        <p className="text-xs text-neutral-400">Original 4K sem marca d'água</p>
                                                    </div>
                                                </div>
                                                <div className="text-sm font-bold text-neutral-900 shrink-0">
                                                    R$ {photo.price.toFixed(2).replace('.', ',')}
                                                </div>
                                            </div>
                                        ))}
                                    </div>

                                    <div className="border-t border-dashed border-neutral-200 pt-4 space-y-2 text-sm">
                                        <div className="flex justify-between text-neutral-600">
                                            <span>Subtotal</span>
                                            <span>R$ {subtotal.toFixed(2).replace('.', ',')}</span>
                                        </div>
                                        {bulkDiscountTotal > 0 && (
                                            <div className="flex justify-between text-primary font-semibold">
                                                <span>Desconto por Volume</span>
                                                <span>- R$ {bulkDiscountTotal.toFixed(2).replace('.', ',')}</span>
                                            </div>
                                        )}
                                        {couponDiscount > 0 && (
                                            <div className="flex justify-between text-emerald-600 font-semibold">
                                                <span>Cupom ({appliedCoupon?.code})</span>
                                                <span>- R$ {couponDiscount.toFixed(2).replace('.', ',')}</span>
                                            </div>
                                        )}
                                    </div>

                                    <div className="border-t border-neutral-900 pt-4 mt-4 flex justify-between items-baseline">
                                        <span className="font-bold text-base text-neutral-900">Total a Pagar</span>
                                        <span className="font-display font-extrabold text-3xl text-emerald-600">
                                            R$ {total.toFixed(2).replace('.', ',')}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        </>
                    )}
                </div>
            </div>

            {/* Sticky CTA no rodapé para Mobile (1 toque sem precisar rolar) */}
            {!loading && !pixData && photos.length > 0 && (
                <div className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-neutral-200 px-4 py-3 shadow-[0_-4px_20px_rgba(0,0,0,0.08)]">
                    <button
                        type="submit"
                        form="one-tap-checkout-form"
                        disabled={isProcessing}
                        className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-extrabold text-sm flex items-center justify-center gap-2 shadow-md disabled:opacity-50"
                    >
                        {isProcessing ? (
                            <><Spinner size="sm" /> Processando...</>
                        ) : paymentMethod === 'pix' ? (
                            <>Gerar PIX Instantâneo • R$ {total.toFixed(2).replace('.', ',')}</>
                        ) : (
                            <>Pagar com Cartão • R$ {total.toFixed(2).replace('.', ',')}</>
                        )}
                    </button>
                </div>
            )}
        </div>
    );
};

export default CheckoutPage;
