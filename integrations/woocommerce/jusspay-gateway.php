<?php
/**
 * Plugin Name: JussPay for WooCommerce
 * Description: Routes approved WooCommerce subscription checkout through the JussPay server without exposing Stripe credentials to WordPress.
 * Version: 0.1.0
 * Author: Juss & Co
 * Requires Plugins: woocommerce
 */

if (!defined('ABSPATH')) {
    exit;
}

add_action('plugins_loaded', function () {
    if (!class_exists('WC_Payment_Gateway')) {
        return;
    }

    final class WC_Gateway_JussPay extends WC_Payment_Gateway {
        const PRODUCT_META = '_jusspay_product';
        const CUSTOMER_META = '_jusspay_customer_ref';
        const RECONCILE_META = '_jusspay_reconcile_attempts';
        // Cover the hosted checkout window with bounded, increasingly sparse retries.
        const RECONCILE_MAX_ATTEMPTS = 32;
        const CHECKOUT_RECEIPT_META = '_jusspay_checkout_receipt';
        const CHECKOUT_SESSION_META = '_jusspay_checkout_session';
        const QUOTE_RECEIPT_TTL = 900;

        public function __construct() {
            $this->id = 'jusspay';
            $this->method_title = 'JussPay';
            $this->method_description = 'Hosted JussPay checkout for approved WooCommerce products. Stripe credentials stay in JussPay.';
            $this->has_fields = true;
            $this->supports = array('products');

            $this->init_form_fields();
            $this->init_settings();

            $this->title = $this->get_option('title', 'JussPay');
            $this->description = $this->get_option('description', 'Secure hosted checkout powered by JussPay.');
            $this->enabled = $this->get_option('enabled', 'no');

            add_action('woocommerce_update_options_payment_gateways_' . $this->id, array($this, 'process_admin_options'));
        }

        public function init_form_fields() {
            $this->form_fields = array(
                'enabled' => array(
                    'title' => 'Enable JussPay',
                    'type' => 'checkbox',
                    'label' => 'Enable hosted JussPay checkout',
                    'default' => 'no',
                ),
                'title' => array(
                    'title' => 'Title',
                    'type' => 'text',
                    'default' => 'JussPay',
                ),
                'description' => array(
                    'title' => 'Description',
                    'type' => 'textarea',
                    'default' => 'Secure hosted checkout powered by JussPay.',
                ),
                'api_base' => array(
                    'title' => 'JussPay API origin',
                    'type' => 'text',
                    'default' => 'https://jusspay.jussco.company',
                    'description' => 'Canonical JussPay production origin or the dedicated Woo staging workers.dev origin only.',
                ),
            );
        }

        private function api_origin() {
            $value = untrailingslashit(trim((string) $this->get_option('api_base', 'https://jusspay.jussco.company')));
            $parts = wp_parse_url($value);
            if (!is_array($parts) || ($parts['scheme'] ?? '') !== 'https' || empty($parts['host']) ||
                isset($parts['user']) || isset($parts['pass']) || isset($parts['port']) ||
                !empty($parts['query']) || !empty($parts['fragment']) ||
                (!empty($parts['path']) && $parts['path'] !== '/')) {
                return '';
            }
            $host = strtolower($parts['host']);
            if ($host !== 'jusspay.jussco.company' &&
                !preg_match('/^jusspay-woocommerce-sandbox\.[a-z0-9-]+\.workers\.dev$/', $host)) {
                return '';
            }
            return 'https://' . $host;
        }

        private function bridge_key() {
            if (!defined('JUSSPAY_WOOCOMMERCE_BRIDGE_KEY')) {
                return '';
            }
            $key = (string) constant('JUSSPAY_WOOCOMMERCE_BRIDGE_KEY');
            return preg_match('/^[A-Za-z0-9_-]{43,128}$/', $key) ? $key : '';
        }

        private function pseudonym_key() {
            if (!defined('JUSSPAY_WOOCOMMERCE_PSEUDONYM_KEY')) {
                return '';
            }
            $key = (string) constant('JUSSPAY_WOOCOMMERCE_PSEUDONYM_KEY');
            return preg_match('/^[A-Za-z0-9_-]{43,128}$/', $key) ? $key : '';
        }

        private function customer_ref($user_id) {
            $key = $this->pseudonym_key();
            if (!$key || !$user_id) {
                return '';
            }
            return rtrim(strtr(base64_encode(hash_hmac('sha256', 'jusspay-woo-customer:v1:' . (string) $user_id, $key, true)), '+/', '-_'), '=');
        }

        private function product_slug($product_id) {
            $slug = sanitize_key((string) get_post_meta($product_id, self::PRODUCT_META, true));
            return preg_match('/^[a-z0-9_]{1,80}$/', $slug) ? $slug : '';
        }

        private function is_supported_line($product, $variation_id, $quantity) {
            // Quotes and orders share one non-variation product and one exact unit.
            return $product instanceof WC_Product && (int) $variation_id === 0
                && !$product->is_type(array('variable', 'variation'))
                && is_numeric($quantity) && (float) $quantity === 1.0;
        }

        private function cart_context() {
            if (!is_user_logged_in() || !WC()->cart) {
                return null;
            }
            $items = array_values(WC()->cart->get_cart());
            if (count($items) !== 1) {
                return null;
            }
            $item = $items[0];
            $product = $item['data'] ?? null;
            if (!$this->is_supported_line($product, $item['variation_id'] ?? 0, $item['quantity'] ?? 0)) {
                return null;
            }
            $slug = $this->product_slug($product->get_id());
            $customer_ref = $this->customer_ref(get_current_user_id());
            if (!$slug || !$customer_ref) {
                return null;
            }
            return array('product' => $slug, 'customerRef' => $customer_ref);
        }

        private function bridge_request($operation, $body) {
            $origin = $this->api_origin();
            $key = $this->bridge_key();
            if (!$origin || !$key || !in_array($operation, array('offer', 'checkout', 'membership'), true)) {
                return new WP_Error('jusspay_unavailable', 'JussPay is not configured.');
            }
            $response = wp_safe_remote_post($origin . '/v1/woocommerce/' . $operation, array(
                'timeout' => 12,
                'redirection' => 0,
                'headers' => array(
                    'Authorization' => 'Bearer ' . $key,
                    'Content-Type' => 'application/json',
                    'Accept' => 'application/json',
                ),
                'body' => wp_json_encode($body),
                'data_format' => 'body',
            ));
            if (is_wp_error($response)) {
                return new WP_Error('jusspay_unavailable', 'JussPay could not be reached.');
            }
            $status = (int) wp_remote_retrieve_response_code($response);
            $decoded = json_decode((string) wp_remote_retrieve_body($response), true);
            if ($status < 200 || $status >= 300 || !is_array($decoded)) {
                $code = is_array($decoded) && !empty($decoded['error']) ? sanitize_key($decoded['error']) : 'bridge_error';
                return new WP_Error('jusspay_' . $code, 'JussPay checkout is unavailable.');
            }
            return $decoded;
        }

        public function is_available() {
            return parent::is_available() && $this->api_origin() && $this->bridge_key() && $this->pseudonym_key() && $this->cart_context();
        }

        private function normalized_quote($offer, $product) {
            $first = $offer['firstInvoiceAmountMinor'] ?? null;
            $renewal = $offer['renewalAmountMinor'] ?? null;
            $currency = is_string($offer['currency'] ?? null) ? strtolower($offer['currency']) : '';
            $interval = $offer['interval'] ?? null;
            $terms = $offer['termsUrl'] ?? null;
            $parts = is_string($terms) ? wp_parse_url($terms) : false;
            if (($offer['product'] ?? null) !== $product || $first !== 100 || !is_int($renewal) || $renewal <= 0 ||
                $currency !== 'usd' || $interval !== 'month' || !is_array($parts) ||
                ($parts['scheme'] ?? '') !== 'https' || empty($parts['host']) ||
                isset($parts['user']) || isset($parts['pass']) || esc_url_raw($terms) !== $terms) {
                return null;
            }
            return array(
                'firstInvoiceAmountMinor' => $first,
                'renewalAmountMinor' => $renewal,
                'currency' => $currency,
                'interval' => $interval,
                'termsUrl' => $terms,
            );
        }

        private function quote_receipt($context, $quote, $expires) {
            $key = $this->pseudonym_key();
            $payload = wp_json_encode(array(
                $this->api_origin(), $context['product'], $context['customerRef'], $expires, $quote
            ));
            if (!$key || !$payload || !$this->api_origin()) {
                return '';
            }
            // The browser receives only a deadline and a signature, not a key or checkout command.
            return $expires . '.' . hash_hmac('sha256', 'jusspay-woo-displayed-quote:v1:' . $payload, $key);
        }

        private function submitted_quote_receipt() {
            $receipt = $_POST['jusspay_quote_receipt'] ?? null;
            if (!is_string($receipt) || strlen($receipt) !== 75 ||
                !preg_match('/\A([0-9]{10})\.[a-f0-9]{64}\z/', $receipt, $match)) {
                return '';
            }
            $expires = (int) $match[1];
            $now = time();
            return $expires <= $now || $expires > $now + self::QUOTE_RECEIPT_TTL ? '' : $receipt;
        }

        private function matches_displayed_quote($context, $quote) {
            $receipt = $this->submitted_quote_receipt();
            if (!$receipt || !$quote) {
                return false;
            }
            $expected = $this->quote_receipt($context, $quote, (int) substr($receipt, 0, 10));
            return $expected !== '' && hash_equals($expected, $receipt);
        }

        public function payment_fields() {
            if ($this->description) {
                echo wpautop(wp_kses_post($this->description));
            }
            $context = $this->cart_context();
            if (!$context) {
                echo '<p>' . esc_html__('JussPay requires one approved product and a signed-in customer.', 'jusspay') . '</p>';
                return;
            }
            $offer = $this->bridge_request('offer', $context);
            if (is_wp_error($offer)) {
                echo '<p>' . esc_html($offer->get_error_message()) . '</p>';
                return;
            }
            $quote = $this->normalized_quote($offer, $context['product']);
            $receipt = $quote ? $this->quote_receipt($context, $quote, time() + self::QUOTE_RECEIPT_TTL) : '';
            if (!$receipt) {
                echo '<p>' . esc_html__('JussPay offer verification failed.', 'jusspay') . '</p>';
                return;
            }
            echo '<p><strong>' . esc_html(sprintf('$%.2f first month, then $%.2f per %s.',
                $quote['firstInvoiceAmountMinor'] / 100, $quote['renewalAmountMinor'] / 100, $quote['interval'])) . '</strong></p>';
            echo '<input type="hidden" name="jusspay_quote_receipt" value="' . esc_attr($receipt) . '">';
            echo '<p><label><input type="checkbox" name="jusspay_intro_consent" value="yes" required> ';
            echo wp_kses_post(sprintf(
                __('I accept the <a href="%s" target="_blank" rel="noopener">terms</a> and automatic renewal shown above.', 'jusspay'),
                esc_url($quote['termsUrl'])
            ));
            echo '</label></p>';
        }

        private function renewal_consent_submitted() {
            $consent = $_POST['jusspay_intro_consent'] ?? null;
            return is_string($consent) && wp_unslash($consent) === 'yes';
        }

        public function validate_fields() {
            if (!$this->renewal_consent_submitted()) {
                wc_add_notice(__('Accept the JussPay renewal terms to continue.', 'jusspay'), 'error');
                return false;
            }
            if (!$this->submitted_quote_receipt()) {
                wc_add_notice(__('The JussPay offer expired. Refresh checkout and review the renewal terms again.', 'jusspay'), 'error');
                return false;
            }
            return true;
        }

        private function order_context($order) {
            if (!$order || (int) $order->get_customer_id() !== (int) get_current_user_id()) {
                return null;
            }
            $items = array_values($order->get_items('line_item'));
            if (count($items) !== 1) {
                return null;
            }
            $item = $items[0];
            $product = $item->get_product();
            if (!$this->is_supported_line($product, $item->get_variation_id(), $item->get_quantity())) {
                return null;
            }
            $slug = $this->product_slug($product->get_id());
            $customer_ref = $this->customer_ref($order->get_customer_id());
            return $slug && $customer_ref ? array('product' => $slug, 'customerRef' => $customer_ref) : null;
        }

        public function process_payment($order_id) {
            if (!$this->renewal_consent_submitted()) {
                wc_add_notice(__('Accept the JussPay renewal terms to continue.', 'jusspay'), 'error');
                return array('result' => 'failure');
            }
            $order = wc_get_order($order_id);
            $context = $this->order_context($order);
            if (!$context) {
                wc_add_notice(__('JussPay order validation failed.', 'jusspay'), 'error');
                return array('result' => 'failure');
            }
            $offer = $this->bridge_request('offer', $context);
            if (is_wp_error($offer)) {
                wc_add_notice($offer->get_error_message(), 'error');
                return array('result' => 'failure');
            }
            $quote = $this->normalized_quote($offer, $context['product']);
            if (!$this->matches_displayed_quote($context, $quote)) {
                wc_add_notice(__('The JussPay offer changed or expired. Refresh checkout and review the renewal terms again.', 'jusspay'), 'error');
                return array('result' => 'failure');
            }
            $consent = array(
                'acceptsTerms' => true,
                'acceptsAutomaticRenewal' => true,
                'firstInvoiceAmountMinor' => $quote['firstInvoiceAmountMinor'],
                'renewalAmountMinor' => $quote['renewalAmountMinor'],
                'interval' => $quote['interval'],
                'termsUrl' => $quote['termsUrl'],
            );
            $currency = strtolower((string) $order->get_currency());
            $order_minor = (int) round(((float) $order->get_total()) * 100);
            if ($currency !== $quote['currency'] ||
                $order_minor !== $consent['firstInvoiceAmountMinor'] ||
                (float) $order->get_total_tax() !== 0.0 ||
                (float) $order->get_shipping_total() !== 0.0 ||
                (float) $order->get_discount_total() !== 0.0) {
                wc_add_notice(__('Woo order totals do not match the JussPay first-invoice contract.', 'jusspay'), 'error');
                return array('result' => 'failure');
            }
            $checkout = $this->bridge_request('checkout', array(
                'product' => $context['product'],
                'customerRef' => $context['customerRef'],
                'orderId' => (string) $order->get_id(),
                'introConsent' => $consent,
            ));
            if (is_wp_error($checkout)) {
                wc_add_notice($checkout->get_error_message(), 'error');
                return array('result' => 'failure');
            }
            $url = esc_url_raw((string) ($checkout['url'] ?? ''));
            $session_id = (string) ($checkout['checkoutSessionId'] ?? '');
            $receipt = (string) ($checkout['checkoutReceipt'] ?? '');
            if (!preg_match('/^cs_(?:test|live)_[A-Za-z0-9_]+$/', $session_id) ||
                !preg_match('/^[A-Za-z0-9_-]{43}$/', $receipt)) {
                wc_add_notice(__('JussPay returned invalid checkout proof.', 'jusspay'), 'error');
                return array('result' => 'failure');
            }
            $parts = wp_parse_url($url);
            if (!is_array($parts) || ($parts['scheme'] ?? '') !== 'https' || ($parts['host'] ?? '') !== 'checkout.stripe.com') {
                wc_add_notice(__('JussPay returned an invalid checkout destination.', 'jusspay'), 'error');
                return array('result' => 'failure');
            }
            $order->update_meta_data(self::PRODUCT_META, $context['product']);
            $order->update_meta_data(self::CUSTOMER_META, $context['customerRef']);
            $order->update_meta_data(self::RECONCILE_META, 0);
            $order->update_meta_data(self::CHECKOUT_RECEIPT_META, $receipt);
            $order->update_meta_data(self::CHECKOUT_SESSION_META, $session_id);
            $order->update_status('on-hold', __('Awaiting verified JussPay entitlement.', 'jusspay'));
            $order->save();
            if (!wp_next_scheduled('jusspay_reconcile_order', array($order->get_id()))) {
                wp_schedule_single_event(time() + 60, 'jusspay_reconcile_order', array($order->get_id()));
            }
            return array('result' => 'success', 'redirect' => $url);
        }

        public function reconcile_order($order_id) {
            $order = wc_get_order($order_id);
            // Reconcile only orders still held for this gateway. WooCommerce may
            // otherwise accept payment completion for a cancelled order.
            if (!$order || $order->is_paid() || !$order->has_status('on-hold') ||
                $order->get_payment_method() !== $this->id) {
                return;
            }
            $product = sanitize_key((string) $order->get_meta(self::PRODUCT_META, true));
            $customer_ref = (string) $order->get_meta(self::CUSTOMER_META, true);
            if (!preg_match('/^[a-z0-9_]{1,80}$/', $product) || !preg_match('/^[A-Za-z0-9_-]{32,96}$/', $customer_ref)) {
                return;
            }
            $session_id = (string) $order->get_meta(self::CHECKOUT_SESSION_META, true);
            $receipt = (string) $order->get_meta(self::CHECKOUT_RECEIPT_META, true);
            if (!preg_match('/^cs_(?:test|live)_[A-Za-z0-9_]+$/', $session_id) ||
                !preg_match('/^[A-Za-z0-9_-]{43}$/', $receipt)) {
                return;
            }
            $membership = $this->bridge_request('membership', array(
                'product' => $product,
                'customerRef' => $customer_ref,
                'orderId' => (string) $order->get_id(),
                'checkoutSessionId' => $session_id,
                'checkoutReceipt' => $receipt,
            ));
            if (!is_wp_error($membership) && ($membership['status'] ?? '') === 'active' &&
                $order->payment_complete($session_id) && $order->is_paid()) {
                $order->add_order_note(__('JussPay entitlement verified.', 'jusspay'));
                return;
            }
            $attempts = min(self::RECONCILE_MAX_ATTEMPTS, max(0, (int) $order->get_meta(self::RECONCILE_META, true)) + 1);
            $order->update_meta_data(self::RECONCILE_META, $attempts);
            $order->save();
            if ($attempts < self::RECONCILE_MAX_ATTEMPTS && !wp_next_scheduled('jusspay_reconcile_order', array($order->get_id()))) {
                wp_schedule_single_event(time() + min(3600, 60 * (2 ** min(6, $attempts))), 'jusspay_reconcile_order', array($order->get_id()));
            }
        }
    }

    add_filter('woocommerce_payment_gateways', function ($gateways) {
        $gateways[] = 'WC_Gateway_JussPay';
        return $gateways;
    });

    add_action('jusspay_reconcile_order', function ($order_id) {
        $gateways = WC()->payment_gateways()->payment_gateways();
        if (isset($gateways['jusspay']) && $gateways['jusspay'] instanceof WC_Gateway_JussPay) {
            $gateways['jusspay']->reconcile_order((int) $order_id);
        }
    });

    add_action('template_redirect', function () {
        if (!is_user_logged_in()) {
            return;
        }
        $path = (string) wp_parse_url(wp_unslash($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH);
        if (!preg_match('#/checkout/jusspay/([1-9][0-9]{0,19})/?$#', $path, $match)) {
            return;
        }
        $order_id = absint($match[1]);
        $order = wc_get_order($order_id);
        if (!$order || (int) $order->get_customer_id() !== (int) get_current_user_id()) {
            return;
        }
        $gateways = WC()->payment_gateways()->payment_gateways();
        if (isset($gateways['jusspay']) && $gateways['jusspay'] instanceof WC_Gateway_JussPay) {
            $gateways['jusspay']->reconcile_order($order_id);
        }
        wp_safe_redirect($order->get_checkout_order_received_url());
        exit;
    });

    add_action('woocommerce_product_options_general_product_data', function () {
        woocommerce_wp_text_input(array(
            'id' => WC_Gateway_JussPay::PRODUCT_META,
            'label' => __('JussPay product slug', 'jusspay'),
            'description' => __('Server-approved JussPay product key, for example chief or promptos.', 'jusspay'),
            'desc_tip' => true,
        ));
    });

    add_action('woocommerce_admin_process_product_object', function ($product) {
        if (!isset($_POST[WC_Gateway_JussPay::PRODUCT_META])) {
            return;
        }
        $value = sanitize_key(wp_unslash($_POST[WC_Gateway_JussPay::PRODUCT_META]));
        if ($value === '' || preg_match('/^[a-z0-9_]{1,80}$/', $value)) {
            $product->update_meta_data(WC_Gateway_JussPay::PRODUCT_META, $value);
        }
    });
});
