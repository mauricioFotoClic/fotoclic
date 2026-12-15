import crypto from 'crypto';
import { getSecret } from './secrets-manager.js';
import { notifyNewSaleToTelegram } from './telegram-ai-service.js';

export function generateOrderAccessToken() {
    return crypto.randomBytes(32).toString('hex');
}

export function getTokenExpiryIso(days = 90) {
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

export function safeTokenEqual(a, b) {
    const bufA = Buffer.from(String(a || ''), 'utf8');
    const bufB = Buffer.from(String(b || ''), 'utf8');
    if (bufA.length === 0 || bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Resolve cliente existente ou cria "Conta Invisível" silenciosamente no Supabase Auth + public.users.
 * Garante que todas as áreas (Minhas Compras, S3 4K, Vendas, Carrinho Abandonado) continuem 100% intactas.
 */
export async function resolveOrCreateInvisibleCustomer(supabase, { userId = null, name = '', email = '', phone = '', cpf = '' }) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(name || 'Cliente').trim() || 'Cliente';
    const cleanPhone = String(phone || '').replace(/\D/g, '');
    const cleanCpf = String(cpf || '').replace(/\D/g, '');

    if (userId) {
        try {
            const { data: existing } = await supabase
                .from('users')
                .select('id, phone, cpf')
                .eq('id', userId)
                .maybeSingle();

            if (existing) {
                const patch = {};
                if (!existing.phone && cleanPhone) patch.phone = cleanPhone;
                if (!existing.cpf && cleanCpf) patch.cpf = cleanCpf;
                if (Object.keys(patch).length > 0) {
                    await supabase.from('users').update(patch).eq('id', userId);
                }
            }
        } catch { /* non-blocking */ }

        return {
            userId,
            existingAccount: true,
            isNewAccount: false,
            allowPasswordSetup: false,
        };
    }

    if (!cleanEmail) {
        return { userId: null, existingAccount: false, isNewAccount: false, allowPasswordSetup: false };
    }

    // 1. Verificar se já existe perfil na tabela public.users
    const { data: existingUser } = await supabase
        .from('users')
        .select('id, name, email, phone, cpf')
        .ilike('email', cleanEmail)
        .maybeSingle();

    if (existingUser) {
        const patch = {};
        if (!existingUser.phone && cleanPhone) patch.phone = cleanPhone;
        if (!existingUser.cpf && cleanCpf) patch.cpf = cleanCpf;
        if (Object.keys(patch).length > 0) {
            await supabase.from('users').update(patch).eq('id', existingUser.id);
        }
        return {
            userId: existingUser.id,
            existingAccount: true,
            isNewAccount: false,
            allowPasswordSetup: false,
        };
    }

    // 2. Criar conta invisível automaticamente via Supabase Auth Admin API
    const randomPassword = `Fc!${crypto.randomBytes(18).toString('base64url')}9a`;
    let resolvedUserId = null;
    let createdFresh = false;

    const { data: createdAuth, error: createErr } = await supabase.auth.admin.createUser({
        email: cleanEmail,
        password: randomPassword,
        email_confirm: true,
        user_metadata: {
            name: cleanName,
            role: 'customer',
            phone: cleanPhone || null,
            cpf: cleanCpf || null,
            invisible_checkout_account: true,
        },
    });

    if (!createErr && createdAuth?.user?.id) {
        resolvedUserId = createdAuth.user.id;
        createdFresh = true;
    } else {
        // Caso o e-mail já exista em auth.users mas ainda não em public.users
        try {
            const { data: listData } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
            const matched = (listData?.users || []).find(
                (u) => (u.email || '').toLowerCase() === cleanEmail
            );
            if (matched?.id) {
                resolvedUserId = matched.id;
            }
        } catch (lookupErr) {
            console.warn('[InvisibleAccount] Fallback listUsers falhou:', lookupErr.message);
        }
    }

    if (!resolvedUserId) {
        throw new Error('Não foi possível preparar seu cadastro automático para entrega das fotos.');
    }

    // 3. Garantir linha correspondente em public.users
    await supabase.from('users').upsert({
        id: resolvedUserId,
        email: cleanEmail,
        name: cleanName,
        role: 'customer',
        phone: cleanPhone || null,
        cpf: cleanCpf || null,
        is_active: true,
    }, { onConflict: 'id' });

    return {
        userId: resolvedUserId,
        existingAccount: !createdFresh,
        isNewAccount: createdFresh,
        allowPasswordSetup: createdFresh,
    };
}

/**
 * Grava/atualiza carrinho do cliente para o Funil de Carrinhos Abandonados do fotógrafo
 */
export async function upsertBuyerCartLead(supabase, userId, photoIds = []) {
    if (!userId || !Array.isArray(photoIds) || photoIds.length === 0) return;
    try {
        await supabase.from('carts').upsert({
            user_id: userId,
            items: photoIds,
            updated_at: new Date().toISOString(),
        }, { onConflict: 'user_id' });
    } catch (err) {
        console.warn('[Checkout Lead] Falha não-crítica ao gravar carrinho lead:', err.message);
    }
}

/**
 * Envia e-mail transacional com link direto sem senha (/pedido/:token) + Minhas Compras
 */
export async function sendOrderConfirmationEmail({ to, buyerName, orderId, orderToken, paymentMethod, totalAmount, photos = [], photographerMap = {} }) {
    if (!to) return false;
    const token = await getSecret('LOCAWEB_SMTP_TOKEN');
    if (!token) return false;

    const siteUrl = process.env.VITE_SITE_URL || 'https://www.fotoclic.com.br';
    const directDownloadUrl = orderToken ? `${siteUrl}/pedido/${orderToken}` : `${siteUrl}/minhas-compras`;
    const totalFormatted = `R$ ${(Number(totalAmount) || 0).toFixed(2).replace('.', ',')}`;
    const methodLabel = String(paymentMethod || 'PIX').toUpperCase();

    const photoListHtml = photos.map((p) => {
        const photogName = photographerMap[p.photographer_id]?.name || 'Fotógrafo FotoClic';
        const priceFormatted = `R$ ${(Number(p.price) || 0).toFixed(2).replace('.', ',')}`;
        return `
            <div style="display:flex;align-items:center;margin-bottom:12px;padding:12px;background:#f8fafc;border-radius:12px;border:1px solid #e2e8f0;">
              ${p.preview_url ? `<img src="${p.preview_url}" width="70" height="70" style="object-fit:cover;border-radius:8px;border:1px solid #cbd5e1;display:block;margin-right:14px;" alt="${p.title || 'Foto'}" />` : ''}
              <div>
                <div style="font-weight:bold;color:#1e293b;font-size:14px;margin-bottom:4px;">${p.title || 'Foto Digital 4K'}</div>
                <div style="color:#64748b;font-size:12px;margin-bottom:3px;">📸 Fotógrafo: <strong>${photogName}</strong></div>
                <div style="font-weight:bold;color:#FF6B00;font-size:13px;">${priceFormatted}</div>
              </div>
            </div>
        `;
    }).join('');

    const html = `
      <!DOCTYPE html>
      <html>
      <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
      <body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
        <div style="max-width:600px;margin:24px auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;">
          <div style="background:#0f172a;padding:24px;text-align:center;">
            <h1 style="margin:0;font-size:26px;font-weight:800;color:#ffffff;">Foto<span style="color:#FF6B00;">Clic</span></h1>
          </div>
          <div style="padding:28px 24px;">
            <p style="font-size:15px;color:#334155;margin:0 0 8px;">Olá, <strong>${buyerName || 'Cliente'}</strong>!</p>
            <h2 style="font-size:21px;font-weight:700;color:#0f172a;margin:0 0 12px;">Pagamento confirmado (${methodLabel})! 🎉</h2>
            <p style="font-size:14px;color:#475569;margin:0 0 20px;">
              Valor aprovado: <strong style="color:#FF6B00;">${totalFormatted}</strong> &bull; Pedido <strong>#${orderId}</strong>
            </p>
            <div style="margin-bottom:20px;">${photoListHtml}</div>
            <div style="text-align:center;margin:28px 0 16px;">
              <a href="${directDownloadUrl}" style="background-color:#FF6B00;color:#ffffff;padding:16px 32px;text-decoration:none;border-radius:50px;font-size:15px;font-weight:bold;display:inline-block;">
                📥 Baixar Minhas Fotos 4K Agora (Sem Senha)
              </a>
            </div>
            <p style="text-align:center;font-size:12px;color:#64748b;margin:0 0 20px;">
              Ou acesse pelo painel: <a href="${siteUrl}/minhas-compras" style="color:#FF6B00;">Minhas Compras</a>
            </p>
            <div style="background:#f8fafc;border-radius:10px;padding:14px;border:1px solid #e2e8f0;font-size:12px;color:#64748b;line-height:1.5;">
              💡 Guarde este e-mail! O botão acima funciona em qualquer celular ou computador por 90 dias sem precisar digitar senha.
            </div>
          </div>
        </div>
      </body>
      </html>
    `;

    try {
        const res = await fetch('https://api.smtplw.com.br/v1/messages', {
            method: 'POST',
            headers: {
                'x-auth-token': token,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                from: 'nao-responda@email.fotoclic.com.br',
                to: [to],
                subject: `🎉 Suas fotos em 4K estão prontas! Pedido #${orderId} - FotoClic`,
                body: html,
            }),
        });
        return res.ok;
    } catch (err) {
        console.warn('[OrderFinalizer] Erro ao enviar e-mail de entrega:', err.message);
        return false;
    }
}

/**
 * Finaliza um pedido pago de forma idempotente (insere vendas, marca PAID, limpa carrinho e dispara e-mail).
 * Usado por: Cartão aprovado na hora, Polling PIX em tempo real e Webhook da Appmax.
 */
export async function finalizePaidOrder(supabase, { billingRecord, paymentMethod = 'PIX' }) {
    if (!billingRecord) return { finalized: false, insertedCount: 0 };

    const orderId = String(billingRecord.billing_id);
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    let buyerId = billingRecord.user_id || billingRecord.metadata?.userId || null;
    const customerEmail = (billingRecord.customer_email || '').toLowerCase().trim();
    const buyerName = billingRecord.customer_name || 'Cliente';

    if (!buyerId && customerEmail) {
        const resolved = await resolveOrCreateInvisibleCustomer(supabase, {
            name: buyerName,
            email: customerEmail,
            phone: billingRecord.customer_phone || '',
            cpf: billingRecord.customer_cpf || '',
        }).catch(() => ({ userId: null }));
        buyerId = resolved.userId;
    }

    const rawItems = Array.isArray(billingRecord.items) && billingRecord.items.length > 0
        ? billingRecord.items
        : (billingRecord.metadata?.photoIds || billingRecord.metadata?.cartIds || []);
    const photoIds = rawItems.filter((id) => typeof id === 'string' && uuidRegex.test(id));

    let photos = [];
    if (photoIds.length > 0) {
        const { data: dbPhotos } = await supabase.from('photos').select('*').in('id', photoIds);
        photos = dbPhotos || [];
    }

    const { data: settingsRow } = await supabase
        .from('system_settings')
        .select('commission_default_rate, commission_custom_rates')
        .eq('id', 1)
        .maybeSingle();

    const defaultRate = settingsRow?.commission_default_rate || 0.06;
    const customRates = settingsRow?.commission_custom_rates || {};

    const isCard = String(paymentMethod || billingRecord.payment_method || '').toLowerCase().includes('card');
    const holdDays = isCard ? 30 : 0;
    const isAvailable = !isCard;
    const availableAtDate = new Date(Date.now() + holdDays * 24 * 60 * 60 * 1000).toISOString();

    let insertedCount = 0;
    for (const photo of photos) {
        const rate = customRates[photo.photographer_id] !== undefined ? customRates[photo.photographer_id] : defaultRate;
        const finalPrice = Number(photo.price) || 0;
        const commissionValue = Number((finalPrice * rate).toFixed(2));

        const { error: saleError } = await supabase.from('sales').upsert({
            photo_id: photo.id,
            photographer_id: photo.photographer_id,
            buyer_id: buyerId,
            buyer_name: buyerName,
            price: finalPrice,
            commission: commissionValue,
            commission_rate: rate,
            sale_date: new Date().toISOString(),
            available_at: availableAtDate,
            is_available: isAvailable,
            billing_id: orderId,
            status: 'completed',
        }, { onConflict: 'photo_id, buyer_id', ignoreDuplicates: true });

        if (!saleError) insertedCount++;
    }

    const accessToken = billingRecord.access_token || billingRecord.metadata?.access_token || generateOrderAccessToken();
    const accessTokenExpiresAt = billingRecord.access_token_expires_at || getTokenExpiryIso(90);
    const alreadySentEmail = Boolean(billingRecord.metadata?.email_sent);
    const alreadyNotifiedTelegram = Boolean(billingRecord.metadata?.telegram_notified);

    const updateFields = {
        user_id: buyerId,
        status: 'PAID',
        payment_method: String(paymentMethod || billingRecord.payment_method || 'PIX').toUpperCase(),
        access_token: accessToken,
        access_token_expires_at: accessTokenExpiresAt,
        updated_at: new Date().toISOString(),
        metadata: {
            ...(billingRecord.metadata || {}),
            userId: buyerId,
            access_token: accessToken,
            email_sent: true,
            email_dispatched_at: alreadySentEmail ? billingRecord.metadata?.email_dispatched_at : new Date().toISOString(),
            telegram_notified: true,
            telegram_notified_at: alreadyNotifiedTelegram ? billingRecord.metadata?.telegram_notified_at : new Date().toISOString(),
            sales_inserted: insertedCount,
        },
    };

    const { data: updatedRows, error: updBillingErr } = await supabase
        .from('abacate_pay_billings')
        .update(updateFields)
        .eq('billing_id', orderId)
        .select('billing_id');

    if (updBillingErr || !updatedRows || updatedRows.length === 0) {
        const fallbackAmount = Number(billingRecord.amount) || Math.round((Number(billingRecord.metadata?.total || 0)) * 100) || 0;
        await supabase.from('abacate_pay_billings').upsert({
            billing_id: orderId,
            amount: fallbackAmount,
            ...updateFields,
        }, { onConflict: 'billing_id' });
    }

    // Limpa itens comprados do carrinho do comprador
    if (buyerId && photoIds.length > 0) {
        try {
            const { data: cartData } = await supabase.from('carts').select('items').eq('user_id', buyerId).maybeSingle();
            if (cartData && Array.isArray(cartData.items)) {
                const remaining = cartData.items.filter((id) => !photoIds.includes(id));
                await supabase.from('carts').update({ items: remaining }).eq('user_id', buyerId);
            }
        } catch { /* non-blocking */ }
    }

    // Buscar mapa de fotógrafos para notificações (E-mail e Telegram)
    const photographerMap = {};
    if ((!alreadySentEmail || !alreadyNotifiedTelegram) && photos.length > 0) {
        const photographerIds = [...new Set(photos.map((p) => p.photographer_id).filter(Boolean))];
        if (photographerIds.length > 0) {
            const { data: phList } = await supabase.from('users').select('id, name, email').in('id', photographerIds);
            (phList || []).forEach((ph) => { photographerMap[ph.id] = ph; });
        }
    }
    const totalAmount = billingRecord.metadata?.total || (Number(billingRecord.amount || 0) / 100) || photos.reduce((s, p) => s + (Number(p.price) || 0), 0);

    // Dispara e-mail de entrega apenas uma vez (idempotência)
    if (!alreadySentEmail && customerEmail && photos.length > 0) {
        await sendOrderConfirmationEmail({
            to: customerEmail,
            buyerName,
            orderId,
            orderToken: accessToken,
            paymentMethod: paymentMethod || billingRecord.payment_method || 'PIX',
            totalAmount,
            photos,
            photographerMap,
        });
    }

    // Dispara notificação em tempo real no Telegram apenas uma vez (idempotência)
    if (!alreadyNotifiedTelegram && photos.length > 0) {
        try {
            const uniquePhotogNames = [...new Set(Object.values(photographerMap).map((p) => p.name).filter(Boolean))];
            await notifyNewSaleToTelegram({
                orderId,
                buyerName,
                customerEmail,
                totalAmount,
                photos,
                paymentMethod: String(paymentMethod || billingRecord.payment_method || 'PIX').toUpperCase(),
                photographerNames: uniquePhotogNames,
            });
        } catch (tgErr) {
            console.warn('[OrderFinalizer] Erro ao notificar venda no Telegram:', tgErr.message);
        }
    }

    return {
        finalized: true,
        insertedCount,
        orderToken: accessToken,
        buyerId,
    };
}
