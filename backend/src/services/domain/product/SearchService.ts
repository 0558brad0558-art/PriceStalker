import axios from 'axios';
import { settingsCache } from '../../../utils/cache';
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
   * Uses Tavily when TAVILY_API_KEY is configured, then falls back to SearXNG.
   * Existing SearXNG-only installations continue to work unchanged.
   */
  async search(query: string): Promise<SearchResult[]> {
    const tavilyApiKey = process.env.TAVILY_API_KEY?.trim();

    if (tavilyApiKey) {
      try {
        const response = await axios.post('https://api.tavily.com/search', {
          api_key: tavilyApiKey,
          query,
          search_depth: 'basic',
          max_results: 10,
          include_answer: false
        }, {
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          timeout: 20000
        });

        const rawResults = response.data?.results;
        if (!Array.isArray(rawResults)) {
          throw new Error('Tavily did not return a results array');
        }

        const results = await this.processResults(rawResults);
        logger.info(`SearchService | Tavily returned ${rawResults.length} results; kept ${results.length}`, 'Product');
        return results;
      } catch (error: any) {
        logger.error('SearchService | Tavily query failed; trying SearXNG fallback', 'Product', error);
      }
    }

    return this.searchWithSearXNG(query);
  }

  private async searchWithSearXNG(query: string): Promise<SearchResult[]> {
    const enabled = await settingsCache.isSearXNGEnabled();
    const searxngUrl = await settingsCache.getSearXNGUrl();

    if (!enabled || !searxngUrl) {
      throw new Error(
        process.env.TAVILY_API_KEY?.trim()
          ? 'Tavily search failed and SearXNG fallback is disabled or not configured'
          : 'SearXNG search is disabled or not configured in System Settings'
      );
    }

    try {
      const cleanBaseUrl = searxngUrl.endsWith('/') ? searxngUrl.slice(0, -1) : searxngUrl;
      const searchUrl = cleanBaseUrl.includes('/search') ? cleanBaseUrl : `${cleanBaseUrl}/search`;
      const response = await axios.get(searchUrl, {
        params: { q: query, format: 'json' },
        headers: { Accept: 'application/json' },
        responseType: 'json',
        timeout: 20000
      });

      const rawResults = response.data?.results;
      if (!Array.isArray(rawResults)) {
        logger.error(
          `SearchService | SearXNG returned an unexpected response (HTTP ${response.status}, content-type ${response.headers?.['content-type'] || 'unknown'})`,
          'Product'
        );
        throw new Error('SearXNG did not return JSON search results. Check that JSON format is enabled on the SearXNG instance.');
      }

      const results = await this.processResults(rawResults);
      logger.info(`SearchService | SearXNG returned ${rawResults.length} results; kept ${results.length}`, 'Product');
      return results;
    } catch (error: any) {
      logger.error('SearchService | SearXNG query failed', 'Product', error);
      if (error.code === 'ECONNABORTED') {
        throw new Error('SearXNG search timed out. Please check your network or SearXNG instance.');
      }
      throw new Error(`Search failed: ${error.response?.data?.error || error.message}`);
    }
  }

  private async processResults(rawResults: any[]): Promise<SearchResult[]> {
    const processedResults: SearchResult[] = [];

    for (const result of rawResults) {
      if (!result || typeof result.url !== 'string') continue;

      let urlObj: URL;
      try {
        urlObj = new URL(result.url);
        if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') continue;
      } catch {
        continue;
      }

      const domain = urlObj.hostname.replace(/^www\./, '');
      let isSupported = false;

      try {
        const config = await this.retailerQueryService.getRetailerForUrl(result.url);
        isSupported = !!config;
      } catch (error: any) {
        logger.error(
          `SearchService | Retailer lookup failed for ${domain}: ${error?.message || 'unknown error'}`,
          'Product'
        );
      }

      processedResults.push({
        title: result.title || domain,
        url: result.url,
        content: result.content || '',
        domain,
        isSupported
      });
    }

    return processedResults;
  }
}
