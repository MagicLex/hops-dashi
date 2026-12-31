import {
  defineField,
  FieldType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import {
  SCORE_STATE_FIELD_UNIVERSAL_IDENTIFIER,
  SCORE_STATE_LIVE_OPTION_UNIVERSAL_IDENTIFIER,
  SCORE_STATE_TOO_FEW_OPTION_UNIVERSAL_IDENTIFIER,
  SCORE_STATE_TRIAL_OPTION_UNIVERSAL_IDENTIFIER,
} from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: SCORE_STATE_FIELD_UNIVERSAL_IDENTIFIER,
  objectUniversalIdentifier:
    STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  type: FieldType.SELECT,
  name: 'dashiScoreState',
  label: 'Score state',
  description: 'Whether the score has proved itself, is on trial, or rests on too few cases.',
  icon: 'IconProgressCheck',
  options: [
    {
      id: SCORE_STATE_LIVE_OPTION_UNIVERSAL_IDENTIFIER,
      value: 'LIVE',
      label: 'Live',
      position: 0,
      color: 'green',
    },
    {
      id: SCORE_STATE_TRIAL_OPTION_UNIVERSAL_IDENTIFIER,
      value: 'TRIAL',
      label: 'On trial',
      position: 1,
      color: 'orange',
    },
    {
      id: SCORE_STATE_TOO_FEW_OPTION_UNIVERSAL_IDENTIFIER,
      value: 'TOO_FEW',
      label: 'Too few cases',
      position: 2,
      color: 'gray',
    },
  ],
  isNullable: true,
  isUIEditable: false,
  isAuditLogged: false,
});
