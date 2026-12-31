const apiBase = (import.meta.env.VITE_API_URL || 'http://localhost:5000/api').replace(/\/+$/, '');

export async function submitContactEnquiry(enquiry) {
  let response;
  try {
    response = await fetch(`${apiBase}/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(enquiry),
    });
  } catch {
    throw new Error('The cafe service could not be reached. Please check your connection and try again.');
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || 'Your message could not be sent. Please try again shortly.');
  if (!data.enquiry?.id) throw new Error('The cafe did not confirm your message. Please try again.');
  return data.enquiry;
}
