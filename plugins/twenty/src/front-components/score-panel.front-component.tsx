import { type CSSProperties, useCallback, useEffect, useState } from 'react';
import { CoreApiClient } from 'twenty-client-sdk/core';
import {
  defineFrontComponent,
  PageLayoutType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';
import { useSelectedRecordIds, useTranslate } from 'twenty-sdk/front-component';
import { IconExternalLink } from 'twenty-ui/icon';
import { Tag } from 'twenty-ui/primitives/data-display';
import { Button } from 'twenty-ui/primitives/input';
import { Text } from 'twenty-ui/primitives/typography';
import { useTheme } from 'twenty-ui/theme';

import { SCORE_PANEL_UNIVERSAL_IDENTIFIER } from 'src/constants/universal-identifiers';
import { formatTime } from 'src/front-components/utils/format-time';
import { getSafeUrl } from 'src/front-components/utils/get-safe-url';
import {
  parseDetails,
  PERSON_SCORE_SELECTION,
  type PersonScore,
} from 'src/sync/person-score';

type LoadState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'loaded'; person: PersonScore | null };

const fetchPersonScore = async (id: string): Promise<PersonScore | null> => {
  const result = await new CoreApiClient().query({
    person: {
      __args: { filter: { id: { eq: id } } },
      ...PERSON_SCORE_SELECTION,
    },
  });

  return (result?.person as PersonScore | null | undefined) ?? null;
};

// Twenty collects words to translate from this file alone, so every text of the
// panel stands here.
type Translate = (message: string, values?: Record<string, string>) => string;

// 0.12 becomes "+12 points", with a true minus sign for what lowers the chance.
const formatPoints = (effect: number, t: Translate): string => {
  const points = Math.round(Math.abs(effect) * 100);

  if (points === 0) {
    return t('under 1 point');
  }

  const signedPoints = `${effect > 0 ? '+' : '−'}${points}`;

  return points === 1
    ? t('{points} point', { points: signedPoints })
    : t('{points} points', { points: signedPoints });
};

const ScorePanel = () => {
  const { t, locale } = useTranslate();
  const theme = useTheme();
  const selectedRecordIds = useSelectedRecordIds();
  const personId = selectedRecordIds.length === 1 ? selectedRecordIds[0] : null;
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((count) => count + 1), []);

  useEffect(() => {
    if (personId === null) {
      return;
    }

    let isCurrent = true;

    setState({ status: 'loading' });
    fetchPersonScore(personId)
      .then((person) => {
        if (isCurrent) {
          setState({ status: 'loaded', person });
        }
      })
      .catch(() => {
        if (isCurrent) {
          setState({ status: 'error' });
        }
      });

    return () => {
      isCurrent = false;
    };
  }, [personId, attempt]);

  if (personId === null) {
    return null;
  }

  const panelStyle: CSSProperties = {
    alignItems: 'flex-start',
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    fontFamily: theme.font.family,
    gap: theme.spacing[2],
    padding: theme.spacing[2],
    width: '100%',
  };

  if (state.status === 'loading') {
    return (
      <div style={panelStyle} aria-busy="true">
        <Text color="secondary">{t('Loading…')}</Text>
      </div>
    );
  }

  if (state.status === 'error') {
    return (
      <div style={panelStyle} role="alert">
        <Text color="secondary">{t('The score could not be loaded.')}</Text>
        <Button variant="outline" size="sm" onClick={retry}>
          {t('Try again')}
        </Button>
      </div>
    );
  }

  const { person } = state;

  if (person === null || person.dashiScoreState === null) {
    return (
      <div style={panelStyle}>
        <Text color="secondary">{t('No score for this person yet')}</Text>
      </div>
    );
  }

  const details = parseDetails(person.dashiDetails);
  const lastSeen = formatTime(person.dashiLastSeenAt, locale);
  const url = getSafeUrl(person.dashiLink?.primaryLinkUrl);
  const isTrial = person.dashiScoreState === 'TRIAL';
  const hasScore =
    person.dashiScoreState !== 'TOO_FEW' && person.dashiScore !== null;

  const getScoreLabel = () => {
    if (details?.recipe === 'account_returns') {
      return t('Chance of coming back');
    }

    if (details?.recipe === 'deal_won') {
      return t('Chance of a won deal');
    }

    return t('Score');
  };

  return (
    <div style={panelStyle}>
      {hasScore ? (
        <>
          <div
            style={{
              alignItems: 'center',
              display: 'flex',
              flexWrap: 'wrap',
              gap: theme.spacing[2],
            }}
          >
            <Text color="primary" size="xl" weight="semibold">
              {`${Math.round(Number(person.dashiScore) * 100)}%`}
            </Text>
            <Text color="secondary">{getScoreLabel()}</Text>
            <Tag color={isTrial ? 'orange' : 'green'}>
              {isTrial ? t('On trial') : t('Live')}
            </Tag>
          </div>
          <Text color="secondary">
            {isTrial
              ? t(
                  'This score is on trial. hops-dashi shows how often it was right so far.',
                )
              : t('hops-dashi shows how often this score was right.')}
          </Text>
        </>
      ) : (
        <Text color="secondary">{t('Too few cases for a score yet')}</Text>
      )}
      {hasScore && details !== null && details.reasons.length > 0 && (
        <ul
          aria-label={t('Reasons')}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: theme.spacing[1],
            listStyle: 'none',
            margin: 0,
            padding: 0,
            width: '100%',
          }}
        >
          {details.reasons.map(({ text, effect }, index) => (
            <li
              key={index}
              style={{
                display: 'flex',
                gap: theme.spacing[2],
                justifyContent: 'space-between',
              }}
            >
              <Text
                color="primary"
                style={{ minWidth: 0, overflowWrap: 'anywhere' }}
              >
                {text}
              </Text>
              <Text color="secondary" style={{ whiteSpace: 'nowrap' }}>
                {formatPoints(effect, t)}
              </Text>
            </li>
          ))}
        </ul>
      )}
      {lastSeen !== null && (
        <Text color="secondary">
          {t('Last seen {time}', { time: lastSeen })}
        </Text>
      )}
      {url !== null && (
        <Button
          variant="outline"
          size="sm"
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          startIcon={<IconExternalLink size={theme.icon.size.sm} />}
        >
          {t('Open in hops-dashi')}
        </Button>
      )}
    </div>
  );
};

export default defineFrontComponent({
  universalIdentifier: SCORE_PANEL_UNIVERSAL_IDENTIFIER,
  name: 'score-panel',
  description: 'The score of a person, its reasons and the last visit.',
  component: ScorePanel,
  widgetAvailability: {
    pageLayoutType: PageLayoutType.RECORD_PAGE,
    objectUniversalIdentifiers: [
      STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.person.universalIdentifier,
    ],
  },
});
