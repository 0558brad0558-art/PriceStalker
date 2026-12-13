import axios from 'axios';
import { RetailerQueryService } from '../retailer/RetailerQueryService';
import { logger } from '../../../utils/system/logger';

export interface SearchResult {
  title: string;
  url: string;
  content: string;
  domain: string;
  isSupported: boolean;
}

export class SearchService {
  private retailerQueryService = new RetailerQueryService();

  /**
   * Uses Tavily exclusively for product discovery.
   * Biases general web search toward retailer/product pages rather than reviews
   * and news, then prioritizes retailers configured for price extraction.
   */
  async search(query: string): Promise<SearchResult[]> {
    const tavilyApiKey = process.env.TAVILY_API_KEY?.trim();
    const cleanQuery = query.trim();

    if (!tavilyApiKey) {
      throw new Error('Tavily search is not configured: TAVILY_API_KEY is missing from the backend environment');
    }
    if (!cleanQuery) {
      throw new Error('A product search query is required');
    }

    try {
      const response = await axios.post('https://api.tavily.com/search', {
        api_key: tavilyApiKey,
        query: `${cleanQuery} price buy online retailer store`,
        search_depth: 'basic',
        max_results: 15,
        include_answer: false
      }, {
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        timeout: 20000
      });

      const rawResults = response.data?.results;
      if (!Array.isArray(rawResults)) {
        throw new Error('Tavily returned an invalid response: expected a results array');
      }

      const results = await this.processResults(rawResults);
      // Put supported retailers first so the most useful add-to-track options
      // are visible before general product pages.
      results.sort((a, b) => Number(b.isSupported) - Number(a.isSupported));
      logger.info(`SearchService | Tavily returned ${rawResults.length} results; kept ${results.length} (${results.filter(result => result.isSupported).length} supported retailers)`, 'Product');
      return results;
    } catch (error: any) {
      const status = error?.response?.status;
      const detail = error?.response?.data?.detail || error?.response?.data?.error || error?.message || 'Unknown Tavily error';
      logger.error(`SearchService | Tavily query failed${status ? ` (HTTP ${status})` : ''}: ${detail}`, 'Product', error);
      throw new Error(`Tavily product search failed${status ? ` (HTTP ${status})` : ''}: ${detail}`);
    }
  }

  private async processResults(rawResults: any[]): Promise<SearchResult[]> {
    const processedResults: SearchResult[] = [];
    const seenUrls = new Set<string>();

    for (const result of rawResults) {
      if (!result || typeof result.url !== 'string') continue;

      let urlObj: URL;
      try {
        urlObj = new URL(result.url);
        if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') continue;
      } catch {
        continue;
      }

      const normalizedUrl = urlObj.toString();
      if (seenUrls.has(normalizedUrl)) continue;
      seenUrls.add(normalizedUrl);

      const domain = urlObj.hostname.replace(/^www\\./i, '');
      let isSupported = false;

      try {
        const config = await this.retailerQueryService.getRetailerForUrl(normalizedUrl);
        isSupported = !!config;
      } catch (error: any) {
        logger.error(`SearchService | Retailer lookup failed for ${domain}: ${error?.message || 'unknown error'}`, 'Product');
      }

      processedResults.push({
        title: result.title || domain,
        url: normalizedUrl,
        content: result.content || '',
        domain,
        isSupported
      });
    }

    return processedResults;
  }
}
