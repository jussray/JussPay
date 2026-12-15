import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../integrations/woocommerce/jusspay-gateway.php',import.meta.url),'utf8');

test('Woo gateway never embeds or requests Stripe secret material',()=>{
  assert.doesNotMatch(source,/STRIPE_SECRET_KEY|STRIPE_WEBHOOK_SECRET|sk_live_|sk_test_|whsec_/);
  assert.match(source,/JUSSPAY_WOOCOMMERCE_BRIDGE_KEY/);
  assert.match(source,/JUSSPAY_WOOCOMMERCE_PSEUDONYM_KEY/);
  assert.doesNotMatch(source,/'bridge_key' => array/);
  assert.doesNotMatch(source,/type' => 'password'/);
});

test('Woo gateway uses only the versioned JussPay bridge routes',()=>{
  assert.ok(source.includes("$origin . '/v1/woocommerce/' . $operation"));
  assert.match(source,/in_array\(\$operation, array\('offer', 'checkout', 'membership'\), true\)/);
  assert.doesNotMatch(source,/\/webhook|\/portal|\/jbh\//);
});

test('Woo gateway derives a pseudonymous customer reference and never forwards a caller price',()=>{
  assert.match(source,/private function pseudonym_key\(\)/);
  assert.match(source,/hash_hmac\('sha256', 'jusspay-woo-customer:v1:'/);
  assert.match(source,/customerRef/);
  assert.doesNotMatch(source,/['"](?:amount|price|unitAmount)['"]\s*=>\s*\$order/);
  assert.match(source,/firstInvoiceAmountMinor/);
  assert.match(source,/renewalAmountMinor/);
  assert.ok(source.includes('$order_minor !== $consent[\'firstInvoiceAmountMinor\']'));
  assert.ok(source.includes('$order->get_total_tax()'));
  assert.ok(source.includes('$order->get_shipping_total()'));
  assert.ok(source.includes('$order->get_discount_total()'));
  assert.ok(source.includes('private function renewal_consent_submitted()'));
  assert.ok(source.includes("if (!$this->renewal_consent_submitted())"));
});

test('Woo gateway restricts checkout and completion to verified server state',()=>{
  assert.match(source,/count\(\$items\) !== 1/);
  assert.match(source,/is_user_logged_in\(\)/);
  assert.match(source,/checkout\.stripe\.com/);
  assert.match(source,/\['status'\] \?\? ''\) === 'active'/);
  assert.match(source,/CHECKOUT_RECEIPT_META/);
  assert.match(source,/CHECKOUT_SESSION_META/);
  assert.match(source,/checkoutSessionId/);
  assert.match(source,/checkoutReceipt/);
  assert.ok(source.includes("'orderId' => (string) $order->get_id()"));
  assert.ok(source.includes("'checkoutSessionId' => $session_id"));
  assert.ok(source.includes("'checkoutReceipt' => $receipt"));
  assert.ok(source.includes('$order->payment_complete($session_id) && $order->is_paid()'));
  assert.match(source,/wp_safe_redirect/);
  assert.ok(source.includes('#/checkout/jusspay/([1-9][0-9]{0,19})/?$#'));
});

test('Woo gateway remote API calls are HTTPS-only and do not follow redirects',()=>{
  assert.match(source,/\(\$parts\['scheme'\] \?\? ''\) !== 'https'/);
  assert.match(source,/wp_safe_remote_post/);
  assert.match(source,/'redirection' => 0/);
  assert.match(source,/Authorization' => 'Bearer '/);
  assert.match(source,/\$host !== 'jusspay\.jussco\.company'/);
  assert.ok(source.includes('jusspay-woocommerce-sandbox\\.'));
  assert.ok(source.includes('\\.workers\\.dev'));
});

test('Woo cart and order reject the same variable or variation line before product mapping',()=>{
  const cart=source.slice(source.indexOf('private function cart_context'),source.indexOf('private function bridge_request'));
  const order=source.slice(source.indexOf('private function order_context'),source.indexOf('public function process_payment'));
  assert.match(source,/\$product instanceof WC_Product/);
  assert.match(source,/\(int\) \$variation_id === 0/);
  assert.ok(source.includes("!$product->is_type(array('variable', 'variation'))"));
  assert.match(cart,/if \(!\$this->is_supported_line\(\$product, \$item\['variation_id'\] \?\? 0, \$item\['quantity'\] \?\? 0\)\) \{\s*return null;\s*\}/);
  assert.match(order,/if \(!\$this->is_supported_line\(\$product, \$item->get_variation_id\(\), \$item->get_quantity\(\)\)\) \{\s*return null;\s*\}/);
  for (const context of [cart,order]) {
    assert.ok(context.indexOf('is_supported_line') < context.indexOf('$this->product_slug($product->get_id())'));
    assert.ok(context.includes('$this->product_slug($product->get_id())'));
  }
});

test('Woo one-item contract never integer-truncates a fractional quantity',()=>{
  assert.match(source,/is_numeric\(\$quantity\)\s*&&\s*\(float\) \$quantity === 1\.0/);
  assert.doesNotMatch(source,/\(int\)[^;\n]*quantity/);
});

test('Woo checkout independently verifies the fresh quote against the signed displayed receipt',()=>{
  const render=source.slice(source.indexOf('public function payment_fields'),source.indexOf('private function renewal_consent_submitted'));
  const checkout=source.slice(source.indexOf('public function process_payment'),source.indexOf('public function reconcile_order'));
  assert.match(render,/\$this->quote_receipt\(\$context, \$quote, time\(\) \+ self::QUOTE_RECEIPT_TTL\)/);
  assert.ok(render.includes('name="jusspay_quote_receipt"'));
  assert.match(render,/\$quote\['firstInvoiceAmountMinor'\]/);
  assert.match(render,/\$quote\['renewalAmountMinor'\]/);
  assert.match(checkout,/\$this->bridge_request\('offer', \$context\)/);
  assert.match(checkout,/\$this->matches_displayed_quote\(\$context, \$quote\)/);
  assert.ok(checkout.indexOf('matches_displayed_quote') < checkout.indexOf("bridge_request('checkout'"));
  assert.match(checkout,/'introConsent' => \$consent/);
});

test('Woo displayed quote receipt is short-lived, fixed-length and bound to its full context',()=>{
  assert.match(source,/const QUOTE_RECEIPT_TTL = 900;/);
  assert.match(source,/jusspay-woo-displayed-quote:v1:/);
  assert.match(source,/\$this->api_origin\(\), \$context\['product'\], \$context\['customerRef'\], \$expires, \$quote/);
  assert.match(source,/\$expires <= \$now \|\| \$expires > \$now \+ self::QUOTE_RECEIPT_TTL/);
  assert.match(source,/hash_equals\(\$expected, \$receipt\)/);
  assert.match(source,/'currency' => \$currency/);
  assert.match(source,/'termsUrl' => \$terms/);
  assert.doesNotMatch(source,/set_transient|WC\(\)->session->set/);
});
