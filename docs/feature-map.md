# HIPO 기능별 화면 목록

가상 PO 설정에서 등록 경로 77개가 화면 구성 요소 61개로 연결된다. 같은 화면을 쓰는 경로는 전달 인자에 따라 동작이 달라질 수 있다. 이 목록은 동작 검증 결과와 별개다.

frontend/scripts/feature-map.cjs에서 생성한다. 경로가 바뀌면 기능 분류와 [검증 기준](quality-loop.md)을 함께 검토한다.

## 가입과 계정

| 경로 | 가상 PO 화면 | 같은 화면을 쓰는 경로 수 |
|---|---|---:|
| Welcome | WelcomeScreen | 1 |
| Login | LoginScreen | 1 |
| Register | RegisterScreen | 1 |
| AccountAccess | AccountAccessScreen | 1 |
| Profile | ProfileScreen | 1 |
| UserProfile | UserProfileScreen | 1 |
| EditProfile | EditProfileScreen | 1 |
| VerificationRequest | VerificationRequestScreen | 1 |
| SecuritySettings | SecuritySettingsScreen | 1 |
| LoginHistory | LoginHistoryScreen | 1 |
| LanguageSelection | LanguageSelectionScreen | 1 |
| Terms | TermsScreen | 1 |
| PrivacyPolicy | PrivacyPolicyScreen | 1 |

## 탐색과 개인화

| 경로 | 가상 PO 화면 | 같은 화면을 쓰는 경로 수 |
|---|---|---:|
| Home | HomeScreen | 1 |
| Menu | MenuScreen | 1 |
| Market | PeopleScreen | 10 |
| People | PeopleScreen | 10 |
| MainTabs | MainTabs | 1 |
| CreatorStart | CreatorStartScreen | 1 |
| Search | SearchScreen | 1 |
| Notification | NotificationScreen | 1 |
| NotificationSettings | NotificationSettingsScreen | 1 |
| News | NewsScreen | 1 |
| Watchlist | WatchlistScreen | 1 |

## PO와 보유 내역

| 경로 | 가상 PO 화면 | 같은 화면을 쓰는 경로 수 |
|---|---|---:|
| Portfolio | PortfolioScreen | 1 |
| PortfolioAnalysis | PortfolioAnalysisScreen | 1 |
| MyShareholders | MyShareholdersScreen | 1 |
| MyInvestments | MyInvestmentsScreen | 1 |
| Dividend | DividendScreen | 1 |
| Wallet | WalletScreen | 1 |
| Charge | VirtualEconomyScreen | 4 |
| TransactionHistory | TransactionHistoryScreen | 1 |
| PaymentHistory | VirtualEconomyScreen | 4 |
| POCharge | VirtualEconomyScreen | 4 |
| Transfer | TransferScreen | 1 |

## 마켓과 연습

| 경로 | 가상 PO 화면 | 같은 화면을 쓰는 경로 수 |
|---|---|---:|
| Practice | PracticeScreen | 1 |
| StockDetail | StockDetailScreen | 1 |
| StockMarket | PeopleScreen | 10 |
| StockAlert | StockAlertScreen | 1 |
| Strategy | StrategyScreen | 1 |
| StrategyDetail | EntityDetailScreen | 5 |
| AdvancedOrder | PeopleScreen | 10 |
| IPOManagement | PeopleScreen | 10 |
| IPOEligibility | PeopleScreen | 10 |
| IPOList | PeopleScreen | 10 |
| IPODetail | PeopleScreen | 10 |
| PreIPOList | PeopleScreen | 10 |
| PreIPODetail | PeopleScreen | 10 |
| MyPreIPOInvestments | MyPreIPOInvestmentsScreen | 1 |

## 게시물과 대화

| 경로 | 가상 PO 화면 | 같은 화면을 쓰는 경로 수 |
|---|---|---:|
| Community | CommunityScreen | 1 |
| CreatePost | CreatePostScreen | 1 |
| PostDetail | PostDetailScreen | 1 |
| Feed | FeedScreen | 1 |
| CommunityDetail | CommunityDetailScreen | 1 |
| CommunityChat | CommunityChatScreen | 1 |
| Messages | MessageScreen | 1 |
| ChatDetail | ChatDetailScreen | 1 |
| ShareholderCommunity | ShareholderCommunityScreen | 1 |
| TierInfo | TierInfoScreen | 1 |

## 팬 활동과 이벤트

| 경로 | 가상 PO 화면 | 같은 화면을 쓰는 경로 수 |
|---|---|---:|
| Competition | CompetitionScreen | 1 |
| CompetitionDetail | EntityDetailScreen | 5 |
| Event | EventScreen | 1 |
| Story | StoryScreen | 1 |
| LiveStream | LiveStreamScreen | 1 |
| LiveStreamDetail | EntityDetailScreen | 5 |
| NFT | NFTScreen | 1 |
| NFTDetail | EntityDetailScreen | 5 |
| Merchandise | MerchandiseScreen | 1 |
| MerchandiseDetail | EntityDetailScreen | 5 |
| Mission | MissionScreen | 1 |
| Ranking | RankingScreen | 1 |
| Invite | InviteScreen | 1 |
| Attendance | AttendanceScreen | 1 |
| FriendRanking | FriendRankingScreen | 1 |

## 운영 심사

| 경로 | 가상 PO 화면 | 같은 화면을 쓰는 경로 수 |
|---|---|---:|
| WithdrawalAdmin | VirtualEconomyScreen | 4 |
| AdminVerification | AdminVerificationScreen | 1 |
| AdminDashboard | AdminDashboardScreen | 1 |

## 별도 웹 화면

아래 파일은 앱 내비게이션 외부의 웹 기능이다. 인물 기록, 검색, 팬 활동, 시세, 차트, 소식과 연결 경로를 브라우저에서 별도로 확인한다.

- [candles.js](../frontend/web/candles.js)
- [directory.js](../frontend/web/directory.js)
- [fan-club.js](../frontend/web/fan-club.js)
- [fan-home.js](../frontend/web/fan-home.js)
- [holders.js](../frontend/web/holders.js)
- [index.html](../frontend/web/index.html)
- [intervals.js](../frontend/web/intervals.js)
- [market.js](../frontend/web/market.js)
- [priceGrid.js](../frontend/web/priceGrid.js)
- [wiki.js](../frontend/web/wiki.js)
