export const getSuggestions = async (chatHistory: [string, string][]) => {
  const chatModel = localStorage.getItem('chatModelKey');
  const chatModelProvider = localStorage.getItem('chatModelProviderId');

  const res = await fetch(`/api/suggestions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      chatHistory,
      chatModel: {
        providerId: chatModelProvider,
        key: chatModel,
      },
    }),
  });

  const data = (await res.json()) as { suggestions: string[] };

  return data.suggestions;
};

export const getApproxLocation = async () => {
  try {
    const res = await fetch('https://free.freeipapi.com/api/json', {
      method: 'GET',
    });

    if (!res.ok) return null;

    const data = await res.json();

    if (typeof data.latitude !== 'number' || typeof data.longitude !== 'number') {
      return null;
    }

    return {
      latitude: data.latitude,
      longitude: data.longitude,
      city: data.cityName || '',
    };
  } catch {
    return null;
  }
};
