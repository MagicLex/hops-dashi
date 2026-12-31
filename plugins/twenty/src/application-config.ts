import { defineApplication, FieldType } from 'twenty-sdk/define';

import {
  ADDRESS_VARIABLE_UNIVERSAL_IDENTIFIER,
  APP_DESCRIPTION,
  APP_DISPLAY_NAME,
  APPLICATION_UNIVERSAL_IDENTIFIER,
  TOKEN_VARIABLE_UNIVERSAL_IDENTIFIER,
} from 'src/constants/universal-identifiers';

export default defineApplication({
  universalIdentifier: APPLICATION_UNIVERSAL_IDENTIFIER,
  displayName: APP_DISPLAY_NAME,
  description: APP_DESCRIPTION,
  logo: 'public/logo.svg',
  applicationVariables: {
    HOPS_DASHI_ADDRESS: {
      universalIdentifier: ADDRESS_VARIABLE_UNIVERSAL_IDENTIFIER,
      label: 'Address of hops-dashi',
      description:
        'Where your team opens hops-dashi, such as https://dashi.example.com.',
      type: FieldType.TEXT,
      isSecret: false,
      isRequired: true,
    },
    HOPS_DASHI_TOKEN: {
      universalIdentifier: TOKEN_VARIABLE_UNIVERSAL_IDENTIFIER,
      label: 'Token',
      description: 'The plug-in token that is set in hops-dashi.',
      type: FieldType.TEXT,
      isSecret: true,
      isRequired: true,
    },
  },
});
