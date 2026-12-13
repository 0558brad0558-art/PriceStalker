import { describe, it, expect, vi, beforeEach } from 'vitest';
import axios from 'axios';
import { SearchService } from '../../src/services/domain/product/SearchService';
import { systemService } from '../../src/services/domain/system';

vi.mock('axios');
vi.mock('../../src/services/domain/system', () => ({
  systemService: { getSetting: vi.fn() }
}));
vi.mock('../../src/services/domain/retailer/RetailerQueryService', () => ({
  RetailerQueryService: vi.fn().mockImplementation(() => ({
    getRetailerForUrl: vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('amazon.com')) return { domain: 'amazon.com' };
      return null;
    })
  }))
}));

describe('SearchService (SearXNG)', () => {
  let searchService: SearchService;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(systemService.getSetting).mockImplementation(async (key: string) => {
      if (key === 'searxng_enabled') return 'true';
      if (key === 'searxng_url') return 'https://search.example.com';
      return null;
    });
    searchService = new SearchService();
  });

  it('refuses to search when SearXNG is disabled', async () => {
    vi.mocked(systemService.getSetting).mockImplementation(async (key: string) =>
      key === 'searxng_enabled' ? 'false' : 'https://search.example.com'
    );

    await expect(searchService.search('MacBook Air')).rejects.toThrow('SearXNG search is disabled');
    expect(axios.get).not.toHaveBeenCalled();
  });

  it('requires a configured SearXNG URL', async () => {
    vi.mocked(systemService.getSetting).mockImplementation(async (key: string) =>
      key === 'searxng_enabled' ? 'true' : null
    );

    await expect(searchService.search('MacBook Air')).rejects.toThrow('SearXNG URL is missing');
    expect(axios.get).not.toHaveBeenCalled();
  });

  it('searches SearXNG and processes supported retailer results', async () => {
    vi.mocked(axios.get).mockResolvedValue({
      data: {
        results: [
          { title: 'Amazon Product', url: 'https://www.amazon.com/dp/B001', content: 'Found in search' }
        ]
      }
    } as any);

    const results = await searchService.search('MacBook Air');

    expect(axios.get).toHaveBeenCalledWith(
      'https://search.example.com/search',
      expect.objectContaining({
        params: { q: 'MacBook Air', format: 'json' },
        timeout: 15000
      })
    );
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      title: 'Amazon Product',
      domain: 'amazon.com',
      isSupported: true,
      content: 'Found in search'
    });
  });

  it('ignores malformed result URLs', async () => {
    vi.mocked(axios.get).mockResolvedValue({
      data: {
        results: [
          { title: 'Bad URL', url: 'not-a-url', content: '...' },
          { title: 'Good URL', url: 'https://ok.com', content: '...' }
        ]
      }
    } as any);

    const results = await searchService.search('test');
    expect(results).toHaveLength(1);
    expect(results[0].domain).toBe('ok.com');
  });

  it('explains when JSON output is not enabled on SearXNG', async () => {
    vi.mocked(axios.get).mockResolvedValue({ data: { message: 'HTML response' } } as any);

    await expect(searchService.search('test')).rejects.toThrow('Ensure JSON format is enabled');
  });

  it('reports SearXNG HTTP errors clearly', async () => {
    vi.mocked(axios.get).mockRejectedValue({
      response: { status: 403, data: { detail: 'Forbidden' } },
      message: 'Request failed'
    });

    await expect(searchService.search('test')).rejects.toThrow('SearXNG product search failed (HTTP 403)');
  });
});
