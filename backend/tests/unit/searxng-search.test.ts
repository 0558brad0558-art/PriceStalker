import { describe, it, expect, vi, beforeEach } from 'vitest';
import axios from 'axios';
import { SearchService } from '../../src/services/domain/product/SearchService';

vi.mock('axios');
vi.mock('../../src/services/domain/retailer/RetailerQueryService', () => ({
  RetailerQueryService: vi.fn().mockImplementation(() => ({
    getRetailerForUrl: vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('amazon.com')) return { domain: 'amazon.com' };
      return null;
    })
  }))
}));

describe('SearchService (Tavily only)', () => {
  let searchService: SearchService;

  beforeEach(() => {
    delete process.env.TAVILY_API_KEY;
    vi.clearAllMocks();
    searchService = new SearchService();
  });

  it('requires a Tavily API key', async () => {
    await expect(searchService.search('MacBook Air')).rejects.toThrow('TAVILY_API_KEY is missing');
    expect(axios.post).not.toHaveBeenCalled();
    expect(axios.get).not.toHaveBeenCalled();
  });

  it('searches Tavily and processes supported retailer results', async () => {
    process.env.TAVILY_API_KEY = 'test-tavily-key';
    vi.mocked(axios.post).mockResolvedValue({
      data: {
        results: [
          { title: 'Amazon Product', url: 'https://www.amazon.com/dp/B001', content: 'Found with Tavily' }
        ]
      }
    } as any);

    const results = await searchService.search('MacBook Air');

    expect(axios.post).toHaveBeenCalledWith(
      'https://api.tavily.com/search',
      expect.objectContaining({ api_key: 'test-tavily-key', query: 'MacBook Air', search_depth: 'basic' }),
      expect.objectContaining({ timeout: 20000 })
    );
    expect(axios.get).not.toHaveBeenCalled();
    expect(results).toHaveLength(1);
    expect(results[0].isSupported).toBe(true);
  });

  it('reports Tavily errors without trying another provider', async () => {
    process.env.TAVILY_API_KEY = 'test-tavily-key';
    vi.mocked(axios.post).mockRejectedValue({
      response: { status: 401, data: { detail: 'Unauthorized' } },
      message: 'Request failed'
    });

    await expect(searchService.search('MacBook Air')).rejects.toThrow('Tavily product search failed (HTTP 401)');
    expect(axios.get).not.toHaveBeenCalled();
  });

  it('ignores malformed result URLs', async () => {
    process.env.TAVILY_API_KEY = 'test-tavily-key';
    vi.mocked(axios.post).mockResolvedValue({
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
});
