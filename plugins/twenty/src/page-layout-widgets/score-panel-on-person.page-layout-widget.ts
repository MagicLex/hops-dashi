import {
  definePageLayoutWidget,
  PageLayoutTabLayoutMode,
  STANDARD_PAGE_LAYOUT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import {
  APP_DISPLAY_NAME,
  SCORE_PANEL_UNIVERSAL_IDENTIFIER,
  SCORE_PANEL_WIDGET_UNIVERSAL_IDENTIFIER,
} from 'src/constants/universal-identifiers';

export default definePageLayoutWidget({
  universalIdentifier: SCORE_PANEL_WIDGET_UNIVERSAL_IDENTIFIER,
  pageLayoutTabUniversalIdentifier:
    STANDARD_PAGE_LAYOUT_UNIVERSAL_IDENTIFIERS.personRecordPage.tabs.home
      .universalIdentifier,
  title: APP_DISPLAY_NAME,
  type: 'FRONT_COMPONENT',
  // High enough to come after what Twenty shows there itself.
  position: { layoutMode: PageLayoutTabLayoutMode.VERTICAL_LIST, index: 100 },
  configuration: {
    configurationType: 'FRONT_COMPONENT',
    frontComponentUniversalIdentifier: SCORE_PANEL_UNIVERSAL_IDENTIFIER,
  },
});
