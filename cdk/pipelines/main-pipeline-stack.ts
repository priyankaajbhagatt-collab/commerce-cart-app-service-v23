// Per-market · per-service CodePipeline (Amway pattern).
//
// ONE Pipeline is provisioned PER MARKET the dev chose at scaffold time.
// Each market pipeline: Source → Build → [Approve] → Deploy-to-{market}.
// The Deploy stage syncs the ArgoCD app `{service}-{market}` in the
// `{service}-{market}` namespace.
//
// One-time setup (SRE):
//   cd cdk/pipelines && npm install
//   export CODESTAR_CONNECTION_ARN=arn:aws:codestar-connections:...:connection/...
//   npx cdk deploy --all

import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as codepipeline from 'aws-cdk-lib/aws-codepipeline';
import * as codepipeline_actions from 'aws-cdk-lib/aws-codepipeline-actions';
import * as codebuild from 'aws-cdk-lib/aws-codebuild';

const SERVICE_NAME = 'commerce-cart-app-service-v23';
const REPO_OWNER   = 'priyankaajbhagatt-collab';
const REPO_NAME    = 'commerce-cart-app-service-v23';
const BRANCH       = 'main';
const AWS_REGION   = 'us-east-1';

// Markets this service is deployed to.
const MARKETS: string[] = [
  'mys',
  'sg',
];

// CodeStar Connection wiring GitHub → CodePipeline. One connection per AWS
// account/org — the same ARN is reused by every per-service pipeline.
const CODESTAR_CONNECTION_ARN =
  process.env.CODESTAR_CONNECTION_ARN ??
  'arn:aws:codestar-connections:us-east-1:381492075615:connection/fed7ad17-4a1a-4f07-8160-f5c6964a45a0';

// Set true for markets that require a manual approval before deploy.
// Default: prod-market approvals via the Slack gate in the deploy step.
const REQUIRES_APPROVAL = false;

interface MarketPipelineStackProps extends cdk.StackProps {
  readonly market: string;
}

export class MarketPipelineStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: MarketPipelineStackProps) {
    super(scope, id, { ...props, env: { region: AWS_REGION } });

    const sourceArtifact = new codepipeline.Artifact('Source');
    const buildArtifact  = new codepipeline.Artifact('Build');

    const buildProject = new codebuild.PipelineProject(this, 'BuildProject', {
      projectName: `${SERVICE_NAME}-${props.market}-build`,
      buildSpec: codebuild.BuildSpec.fromSourceFilename('buildspec.yml'),
      environment: {
        buildImage: codebuild.LinuxBuildImage.STANDARD_7_0,
        privileged: true,
      },
      environmentVariables: {
        TARGET_MARKET: { value: props.market },
        AWS_DEFAULT_REGION: { value: AWS_REGION },
      },
    });

    const deployProject = new codebuild.PipelineProject(this, 'DeployProject', {
      projectName: `${SERVICE_NAME}-${props.market}-deploy`,
      buildSpec: codebuild.BuildSpec.fromSourceFilename('deployspec.yml'),
      environmentVariables: {
        TARGET_MARKET: { value: props.market },
      },
    });

    new codepipeline.Pipeline(this, 'Pipeline', {
      pipelineName: `${SERVICE_NAME}-${props.market}-pipeline`,
      stages: [
        {
          stageName: 'Source',
          actions: [
            new codepipeline_actions.CodeStarConnectionsSourceAction({
              actionName: 'GitHub',
              owner: REPO_OWNER,
              repo: REPO_NAME,
              branch: BRANCH,
              connectionArn: CODESTAR_CONNECTION_ARN,
              output: sourceArtifact,
            }),
          ],
        },
        {
          stageName: 'Build',
          actions: [
            new codepipeline_actions.CodeBuildAction({
              actionName: 'Build',
              project: buildProject,
              input: sourceArtifact,
              outputs: [buildArtifact],
            }),
          ],
        },
        {
          stageName: 'Deploy',
          actions: [
            ...(REQUIRES_APPROVAL
              ? [new codepipeline_actions.ManualApprovalAction({
                  actionName: 'Approve',
                  runOrder: 1,
                })]
              : []),
            new codepipeline_actions.CodeBuildAction({
              actionName: 'Deploy',
              project: deployProject,
              input: buildArtifact,
              runOrder: REQUIRES_APPROVAL ? 2 : 1,
            }),
          ],
        },
      ],
    });

    cdk.Tags.of(this).add('Service', SERVICE_NAME);
    cdk.Tags.of(this).add('Product', 'commerce-cart');
    cdk.Tags.of(this).add('Market', props.market);
    cdk.Tags.of(this).add('ManagedBy', 'cdk');
  }
}

const app = new cdk.App();
for (const market of MARKETS) {
  new MarketPipelineStack(app, `CommerceCartAppServiceV23MarketPipeline-${market}`, { market });
}
