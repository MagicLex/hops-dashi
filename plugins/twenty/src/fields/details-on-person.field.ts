import {
  defineField,
  FieldType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

import { DETAILS_FIELD_UNIVERSAL_IDENTIFIER } from 'src/constants/universal-identifiers';

export default defineField({
  universalIdentifier: DETAILS_FIELD_UNIVERSAL_IDENTIFIER,
  objectUniversalIdentifier:
    STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
  type: FieldType.RAW_JSON,
  name: 'dashiDetails',
  label: 'Score details',
  description: 'What is predicted, when, and all reasons. The panel reads it.',
  icon: 'IconListDetails',
  isNullable: true,
  isUIEditable: false,
  isAuditLogged: false,
});
