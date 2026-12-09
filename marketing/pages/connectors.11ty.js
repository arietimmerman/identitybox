import {connectorPage} from '../scripts/connector-pages.mjs';

export default class {
  data() {
    return {
      pagination: {data: 'connectors', size: 1, alias: 'connector'},
      permalink: data => `integrations/${data.connector.id}.html`,
      aiBridge: true,
      cta: true,
      eleventyComputed: {
        title: data => `${data.connector.label} integration`,
        description: data => `${data.connector.objects} with ${data.connector.label} via ${data.connector.transport}. Explore setup requirements and supported governance operations.`,
        route: data => `/integrations/${data.connector.id}`,
      },
    };
  }
  render({connector}) {
    return connectorPage(connector, '');
  }
}
