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
  mandateAmount: '10.00',
  mandateMaxCharges: 10,
  opencodeApiKey: process.env.OPencode_API_KEY || 'sk-ALRrqf4CrbcVEqkBjmAodRNh0eI8NNAysZIXt6w91Zca2jwMEJgqcZ95tIpw3nst',
  opencodeApiUrl: process.env.OPencode_API_URL || 'https://opencode.ai/zen/go/v1/chat/completions',
  agentModel: process.env.AGENT_MODEL || 'deepseek-v4-flash',
  port: Number(process.env.FULL_APP_PORT || 3400),
}
