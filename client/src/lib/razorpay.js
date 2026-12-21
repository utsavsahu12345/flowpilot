const SRC = 'https://checkout.razorpay.com/v1/checkout.js';
let loading;

/** Loads Razorpay Checkout once, on demand (only when the user clicks Upgrade). */
export function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = SRC;
      s.async = true;
      s.onload = () => resolve(window.Razorpay);
      s.onerror = () => {
        loading = null;
        reject(new Error('Could not load Razorpay Checkout. Check your connection or ad blocker.'));
      };
      document.body.appendChild(s);
    });
  }
  return loading;
}

/** Opens the embedded checkout for a subscription. Resolves with the signed payment response. */
export async function openSubscriptionCheckout({ keyId, subscriptionId, name, prefill, description }) {
  const Razorpay = await loadRazorpay();
  return new Promise((resolve, reject) => {
    const rzp = new Razorpay({
      key: keyId,
      subscription_id: subscriptionId,
      name,
      description,
      prefill,
      theme: { color: '#4f46e5' },
      handler: (response) => resolve(response),
      modal: { ondismiss: () => reject(Object.assign(new Error('Checkout closed'), { dismissed: true })) },
    });
    rzp.on('payment.failed', (resp) => reject(new Error(resp?.error?.description || 'Payment failed')));
    rzp.open();
  });
}
