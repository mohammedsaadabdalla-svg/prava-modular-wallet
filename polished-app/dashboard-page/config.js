export default {
  publishableKey: process.env.PRAVA_PUBLISHABLE_KEY || 'pk_test_A9Tt2dKq55t0rFPwz9RdP2FkwfM9R8PpA5ZSb_RD23E',
  secretKey: process.env.PRAVA_SECRET_KEY || 'sk_test_81abd18c4ac6_O20Dr3LmmIxSBX40Q10MXoMyVDTcSImkI61oAVXXsOs',
  apiBase: process.env.PRAVA_API_BASE || 'https://sandbox.api.prava.space',
  customerId: process.env.PRAVA_CUSTOMER_ID || 'demo_user_001',
  customerEmail: process.env.PRAVA_CUSTOMER_EMAIL || 'demo@example.com',
  merchant: {
    name: 'Test Mart',
    url: 'https://testmart.example.com',
    country: 'US',
  },
  walletApiUrl: process.env.PRAVA_WALLET_API_URL || 'https://pay-api.prava.space',
  agentStatePath: process.env.PRAVA_STATE_DIR || (process.env.HOME || process.env.USERPROFILE || '/root') + '/.prava/agent.json',
  port: Number(process.env.DASHBOARD_PORT || 3500),
}
