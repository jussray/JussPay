<?php
// Isolated behavioral test: no WordPress installation, network, or credentials.
define('ABSPATH', '/');
define('JUSSPAY_WOOCOMMERCE_BRIDGE_KEY', str_repeat('T', 43));
class WC_Payment_Gateway {
    public $id, $method_title, $method_description, $has_fields, $supports, $form_fields, $title, $description, $enabled;
    public function init_settings() {}
    public function get_option($key, $default) { return $default; }
}
function add_action($hook, $callback) { if ($hook === 'plugins_loaded') { $callback(); } }
function add_filter($hook, $callback) {}
function wc_get_order($id) { return $GLOBALS['fixture_order']; }
function sanitize_key($value) { return preg_replace('/[^a-z0-9_-]/', '', strtolower($value)); }
function untrailingslashit($value) { return rtrim($value, '/'); }
function wp_parse_url($value) { return parse_url($value); }
function esc_url_raw($value) { return filter_var($value, FILTER_VALIDATE_URL) ?: ''; }
function wp_json_encode($value) { return json_encode($value); }
function is_wp_error($response) { return false; }
function wp_safe_remote_post($url, $args) {
    ++$GLOBALS['lookups'];
    return array('status' => $GLOBALS['membership']);
}
function wp_remote_retrieve_response_code($response) { return 200; }
function wp_remote_retrieve_body($response) { return json_encode($response); }
function wp_next_scheduled($hook, $args) { return false; }
function wp_schedule_single_event($at, $hook, $args) { ++$GLOBALS['retries']; $GLOBALS['scheduled_at'] = $at; }
function __($text, $domain) { return $text; }

final class FixtureOrder {
    public $completions = 0;
    public $notes = 0;
    public $attempts = 0;
    public function __construct(private $status, private $method, private $complete_result) {}
    public function is_paid() { return in_array($this->status, array('processing', 'completed'), true); }
    public function has_status($status) { return $this->status === $status; }
    public function get_payment_method() { return $this->method; }
    public function get_id() { return 12; }
    public function get_meta($key, $single) {
        return array(
            WC_Gateway_JussPay::PRODUCT_META => 'test_product',
            WC_Gateway_JussPay::CUSTOMER_META => str_repeat('R', 43),
            WC_Gateway_JussPay::CHECKOUT_SESSION_META => 'cs_test_fixture',
            WC_Gateway_JussPay::CHECKOUT_RECEIPT_META => str_repeat('P', 43),
            WC_Gateway_JussPay::RECONCILE_META => $this->attempts,
        )[$key];
    }
    public function payment_complete($session) {
        ++$this->completions;
        if ($this->complete_result) { $this->status = 'processing'; }
        return $this->complete_result;
    }
    public function update_meta_data($key, $value) { $this->attempts = $value; }
    public function save() {}
    public function add_order_note($text) { ++$this->notes; }
}

require getenv('JUSSPAY_TEST_GATEWAY') ?: __DIR__ . '/../integrations/woocommerce/jusspay-gateway.php';
$gateway = new WC_Gateway_JussPay();
$failures = 0;
foreach (array(
    'approved on-hold' => array('on-hold', 'jusspay', true, 'active', array(1, 1, 1, 0, 0)),
    'cancelled' => array('cancelled', 'jusspay', true, 'active', array(0, 0, 0, 0, 0)),
    'refunded' => array('refunded', 'jusspay', true, 'active', array(0, 0, 0, 0, 0)),
    'moved to other gateway' => array('on-hold', 'other', true, 'active', array(0, 0, 0, 0, 0)),
    'already paid' => array('processing', 'jusspay', true, 'active', array(0, 0, 0, 0, 0)),
    'Woo completion failure' => array('on-hold', 'jusspay', false, 'active', array(1, 1, 0, 1, 1)),
    'payment pending' => array('on-hold', 'jusspay', true, 'pending', array(1, 0, 0, 1, 1)),
) as $label => [$status, $method, $result, $membership, $expected]) {
    $lookups = $retries = 0;
    $fixture_order = new FixtureOrder($status, $method, $result);
    $gateway->reconcile_order(12);
    $actual = array($lookups, $fixture_order->completions, $fixture_order->notes, $retries, $fixture_order->attempts);
    if ($actual !== $expected) {
        ++$failures;
        echo "$label: expected " . json_encode($expected) . '; observed ' . json_encode($actual) . PHP_EOL;
    } else {
        echo "PASS $label" . PHP_EOL;
    }
}
$quote = new ReflectionMethod(WC_Gateway_JussPay::class, 'normalized_quote');
$offer = json_decode(file_get_contents(__DIR__ . '/fixtures/woocommerce-offer.json'), true, 512, JSON_THROW_ON_ERROR);
$expected_quote = array_intersect_key($offer, array_flip(array(
    'firstInvoiceAmountMinor', 'renewalAmountMinor', 'currency', 'interval', 'termsUrl',
)));
$actual_quote = $quote->invoke($gateway, $offer, 'chief');
if ($actual_quote !== $expected_quote || $quote->invoke($gateway, $offer, 'other') !== null) {
    ++$failures;
    echo 'FAIL bridge response quote contract' . PHP_EOL;
} else {
    echo 'PASS bridge response quote contract' . PHP_EOL;
}
foreach (array(5 => true, 30 => true, 31 => false) as $prior_attempts => $should_retry) {
    $lookups = $retries = $scheduled_at = 0;
    $membership = 'processing';
    $fixture_order = new FixtureOrder('on-hold', 'jusspay', true);
    $fixture_order->attempts = $prior_attempts;
    $before = time();
    $gateway->reconcile_order(12);
    if ($retries !== (int) $should_retry || $fixture_order->completions !== 0 ||
        ($should_retry && ($scheduled_at < $before + 3599 || $scheduled_at > time() + 3600))) {
        ++$failures;
        echo "FAIL bounded delayed recovery at attempt $prior_attempts" . PHP_EOL;
    } else {
        echo "PASS bounded delayed recovery at attempt $prior_attempts" . PHP_EOL;
    }
}
exit($failures ? 1 : 0);
