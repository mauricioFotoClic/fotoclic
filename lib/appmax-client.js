// Appmax API Helper Client for Serverless Functions
// Supports OAuth2 JWT token caching with automatic renewal and direct API Key usage.
import { getSecrets, reportRuntimeKeyFailure } from './secrets-manager.js';

let cachedToken = null;
let cachedTokenKeyHash = '';
let tokenExpiresAt = 0;

function getEnvironmentFromValue(envVal) {
  return envVal === 'production' ? 'production' : 'sandbox';
}

function getBaseUrlForEnv(envName) {
  return envName === 'production'
    ? 'https://api.appmax.com.br/v1'
    : 'https://api.sandboxappmax.com.br/v1';
}

function getAuthUrlForEnv(envName) {
  return envName === 'production'
    ? 'https://auth.appmax.com.br/oauth2/token'
    : 'https://auth.sandboxappmax.com.br/oauth2/token';
}

function getEnvironment() {
  return process.env.APPMAX_ENV === 'production' ? 'production' : 'sandbox';
}

function getBaseUrl() {
  return getBaseUrlForEnv(getEnvironment());
}

/**
 * Retorna o token de acesso válido para a Appmax (lendo do Cofre com fallback para process.env)
 */
async function getAccessTokenWithEnv() {
  const creds = await getSecrets(['APPMAX_API_KEY', 'APPMAX_CLIENT_ID', 'APPMAX_CLIENT_SECRET', 'APPMAX_ENV']);
  const envName = getEnvironmentFromValue(creds.APPMAX_ENV || process.env.APPMAX_ENV);

  if (creds.APPMAX_API_KEY) {
    return { token: creds.APPMAX_API_KEY, envName };
  }

  const clientId = creds.APPMAX_CLIENT_ID;
  const clientSecret = creds.APPMAX_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    console.warn("[Appmax Client] Credenciais APPMAX_CLIENT_ID / APPMAX_CLIENT_SECRET não configuradas.");
    return { token: creds.APPMAX_API_KEY || 'demo_sandbox_token', envName };
  }

  const keySignature = `${envName}:${clientId.slice(0, 8)}:${clientSecret.slice(-4)}`;
  const now = Date.now();
  if (cachedToken && cachedTokenKeyHash === keySignature && tokenExpiresAt > now + 60000) {
    return { token: cachedToken, envName };
  }

  try {
    const authUrl = getAuthUrlForEnv(envName);
    const params = new URLSearchParams();
    params.append('grant_type', 'client_credentials');
    params.append('client_id', clientId);
    params.append('client_secret', clientSecret);

    const response = await fetch(authUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: params.toString()
    });

    const raw = await response.text();
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error(`Resposta de autenticação inválida da Appmax: ${raw.slice(0, 200)}`);
    }

    if (!response.ok || !data.access_token) {
      const errMsg = `Falha ao obter token OAuth2 da Appmax: ${data.message || data.error_description || response.statusText}`;
      if (response.status === 401 || response.status === 403 || response.status === 400) {
        reportRuntimeKeyFailure('appmax', errMsg, ['APPMAX_CLIENT_ID', 'APPMAX_CLIENT_SECRET']).catch(() => {});
      }
      throw new Error(errMsg);
    }

    cachedToken = data.access_token;
    cachedTokenKeyHash = keySignature;
    tokenExpiresAt = now + (data.expires_in ? (data.expires_in - 300) * 1000 : 55 * 60 * 1000);
    return { token: cachedToken, envName };
  } catch (err) {
    console.error("[Appmax Client] Erro na autenticação OAuth2:", err);
    throw err;
  }
}

async function getAccessToken() {
  const { token } = await getAccessTokenWithEnv();
  return token;
}

/**
 * Auxiliar para fazer requisições seguras à API da Appmax
 */
async function apiRequest(endpoint, payload) {
  const { token, envName } = await getAccessTokenWithEnv();
  const baseUrl = getBaseUrlForEnv(envName);
  const url = `${baseUrl}${endpoint}`;

  const headers = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${token}`
  };

  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });

  const rawText = await response.text();
  let data;
  try {
    data = JSON.parse(rawText);
  } catch {
    data = { error: rawText || `Erro HTTP ${response.status} da Appmax` };
  }

  if (!response.ok || data.success === false) {
    let errorMsg = data.message || data.text || data.error;

    if (data.errors) {
      if (typeof data.errors === 'string') {
        errorMsg = data.errors;
      } else if (data.errors.message) {
        if (typeof data.errors.message === 'object') {
          errorMsg = Object.values(data.errors.message).flat().join(' ');
        } else {
          errorMsg = data.errors.message;
        }
      } else if (typeof data.errors === 'object') {
        errorMsg = Object.values(data.errors).flat().join(' ');
      }
    }

    if (!errorMsg) {
      errorMsg = `Erro na comunicação com a Appmax (Status ${response.status})`;
    }
    
    if (response.status === 404 && errorMsg.includes('Merchant not found')) {
      throw new Error('A aplicação na Appmax precisa estar vinculada à sua loja na Sandbox (ou utilize a Chave de API direta APPMAX_API_KEY no painel).');
    }
    
    throw new Error(errorMsg);
  }

  return data.data || data;
}

/**
 * Cria ou atualiza um cliente (Customer) na Appmax
 */
async function createCustomer({ firstname, first_name, lastname, last_name, email, cpf, telephone, phone, ip }) {
  const cleanCpf = (cpf || '').replace(/\D/g, '');
  const cleanPhone = (phone || telephone || '').replace(/\D/g, '');
  const fName = (first_name || firstname || 'Cliente').trim();
  const lName = (last_name || lastname || 'FotoClic').trim();

  const payload = {
    first_name: fName,
    last_name: lName,
    firstname: fName,
    lastname: lName,
    email: (email || '').trim().toLowerCase(),
    cpf: cleanCpf || '00000000000',
    phone: cleanPhone || '11999999999',
    telephone: cleanPhone || '11999999999',
    ip: ip || '127.0.0.1'
  };

  const result = await apiRequest('/customers', payload);
  return result?.customer || result;
}

/**
 * Cria um pedido (Order) com Split de Pagamentos na Appmax
 */
async function createOrder({ customer_id, products, total, split }) {
  const customerId = typeof customer_id === 'object' ? (customer_id?.id || customer_id?.customer_id) : customer_id;
  const toCents = (val) => Math.round((Number(val) || 0) * 100);

  const payload = {
    customer_id: Number(customerId) || customerId,
    products: products.map((p, idx) => {
      const centsValue = toCents(p.unit_value !== undefined ? p.unit_value : p.price);
      return {
        id: p.id || (idx + 1),
        sku: String(p.id || idx + 1),
        name: p.name || p.title || `Foto #${p.id || idx + 1}`,
        title: p.title || p.name || `Foto #${p.id || idx + 1}`,
        quantity: Number(p.quantity || p.qty || 1),
        qty: Number(p.qty || p.quantity || 1),
        unit_value: centsValue,
        price: centsValue
      };
    }),
    total: toCents(total)
  };

  if (split && Array.isArray(split) && split.length > 0) {
    payload.split = split.map(s => ({
      ...s,
      amount: toCents(s.amount)
    }));
  }

  const result = await apiRequest('/orders', payload);
  return result?.order || result;
}

/**
 * Processa pagamento via PIX na Appmax
 */
async function payWithPix({ order_id, cpf, document_number }) {
  const orderId = typeof order_id === 'object' ? (order_id?.id || order_id?.order_id) : order_id;
  const cleanCpf = (cpf || document_number || '').replace(/\D/g, '');

  const payload = {
    order_id: Number(orderId) || orderId,
    payment_data: {
      pix: {
        document_number: cleanCpf || undefined
      }
    }
  };

  return await apiRequest('/payments/pix', payload);
}

/**
 * Processa pagamento via Cartão de Crédito na Appmax
 */
async function payWithCreditCard({ order_id, card_token, installments, cvv, cpf, document_number }) {
  const orderId = typeof order_id === 'object' ? (order_id?.id || order_id?.order_id) : order_id;
  const cleanCpf = (cpf || document_number || '').replace(/\D/g, '');

  const payload = {
    order_id: Number(orderId) || orderId,
    payment_data: {
      card: {
        card_token: card_token,
        token: card_token,
        installments: Number(installments) || 1,
        cvv: cvv || '123',
        document_number: cleanCpf || undefined
      }
    }
  };

  return await apiRequest('/payments/credit-card', payload);
}

/**
 * Registra ou atualiza um recebedor (fotógrafo) para o Split na Appmax
 */
async function createRecipient({ name, email, document, bank_code, bank_agency, bank_account, bank_account_digit, pix_key }) {
  const payload = {
    name,
    email,
    document: (document || '').replace(/\D/g, ''),
    bank_code,
    bank_agency,
    bank_account,
    bank_account_digit,
    pix_key
  };

  return await apiRequest('/recipients', payload);
}

export default {
  getAccessToken,
  createCustomer,
  createOrder,
  payWithPix,
  payWithCreditCard,
  createRecipient,
  getBaseUrl
};

export {
  getAccessToken,
  createCustomer,
  createOrder,
  payWithPix,
  payWithCreditCard,
  createRecipient,
  getBaseUrl
};
