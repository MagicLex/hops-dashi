"""The recipes in the order in which the scorer tries them. The first with enough data runs."""

from scorer.recipes import account_returns, deal_won

ORDER = [deal_won, account_returns]
