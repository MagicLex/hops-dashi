import {
  defineField,
  FieldType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { SCORE_FIELD_UNIVERSAL_IDENTIFIER } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: SCORE_FIELD_UNIVERSAL_IDENTIFIER,
  objectUniversalIdentifier:
    STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  type: FieldType.NUMBER,
  name: 'dashiScore',
  label: 'Score',
  description: 'How likely this person is to do what hops-dashi predicts.',
  icon: 'IconTargetArrow',
  universalSettings: { dataType: 'float', decimals: 0, type: 'percentage' },
  isNullable: true,
  isUIEditable: false,
  isAuditLogged: false,
});
